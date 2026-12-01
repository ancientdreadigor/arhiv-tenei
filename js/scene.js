// Scene view: image node with pan / pinch-zoom, invisible hotspots (no outlines), lighting, presence visuals.
const CLOSE_ZOOM = 1.8, LOOK_ZOOM = 2.2;
// 1.1: on a phone the whole room fits the screen (contain); close looks and the zoom limit follow a reference scale
const PHONE_Q = '(max-width: 640px), (max-height: 500px)';
const HOLD_MS = 1500, TAP_MOVE = 10, TAP_MS = 450, DWELL_MS = 1400;

export class SceneView {
  constructor(game, assets, handlers) {
    this.g = game; this.assets = assets; this.h = handlers;
    this.vp = document.getElementById('viewport');
    this.stage = document.getElementById('stage');
    this.img = document.getElementById('scene-img');
    this.img2 = document.getElementById('scene-img-next');
    this.pl = document.getElementById('presence-layer');
    this.ring = document.getElementById('hold-ring');
    this.iw = 1280; this.ih = 720;
    this.s = 1; this.tx = 0; this.ty = 0; this.zoom = 1;
    this.pointers = new Map();
    this.cache = new Map(); this.inflight = new Map(); this.showSeq = 0; this.spots = []; this.curUrl = '';
    this.bind();
    // the picture always follows the real size of the view: rotation, the phone browser bars coming and going, the screen being shown after being hidden
    const refit = () => { if (this.rf) return; this.rf = requestAnimationFrame(() => { this.rf = 0; this.fit(true); }); };
    window.addEventListener('resize', refit);
    window.addEventListener('orientationchange', () => { refit(); setTimeout(refit, 250); setTimeout(refit, 700); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', refit);
    if (window.ResizeObserver) new ResizeObserver(refit).observe(this.vp);
    // coming back to the page (the phone was locked, a tab switch) or the network returning: make sure a picture is on screen
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refit(); this.ensureShown(); } });
    window.addEventListener('pageshow', () => { refit(); this.ensureShown(); });
    window.addEventListener('online', () => this.ensureShown());
    setInterval(() => this.ensureShown(), 3000);
  }

  assetUrl(asset) { return this.assetUrls(asset)[0]; }
  /** the wanted file first, then the other size (the lighter one is the fallback on a bad network) */
  assetUrls(asset) {
    const id = asset.split('/').pop();
    const m = this.assets.manifest.assets[id];
    const want = Math.max(window.innerWidth, window.innerHeight * 16 / 9) * Math.min(window.devicePixelRatio || 1, 2);
    const big = `${this.assets.base}/${m.files['1280'] || m.files['800']}`, small = `${this.assets.base}/${m.files['800'] || m.files['1280']}`;
    return want > 900 ? [...new Set([big, small])] : [...new Set([small, big])];
  }
  /** one request per file, shared by everyone who waits for it; a failed one is forgotten so that it can be asked again */
  load(url) {
    const hit = this.cache.get(url); if (hit) { this.cache.delete(url); this.cache.set(url, hit); return Promise.resolve(hit); }
    if (this.inflight.has(url)) return this.inflight.get(url);
    const pr = new Promise(res => {
      const im = new Image(); im.decoding = 'async';
      im.onload = () => { (im.decode ? Promise.race([im.decode().catch(() => {}), new Promise(r => setTimeout(r, 1500))]) : Promise.resolve()).then(() => res(im.naturalWidth > 0 ? im : null)); };
      im.onerror = () => res(null);
      im.src = url;
    }).then(im => {
      this.inflight.delete(url);
      if (im) { this.cache.set(url, im); while (this.cache.size > 14) this.cache.delete(this.cache.keys().next().value); }
      return im;
    });
    this.inflight.set(url, pr); return pr;
  }
  /** a picture for a place, however long it takes: the wanted size, the other size after a few seconds, and again with a pause, until it comes or the player has gone elsewhere */
  async loadScene(asset, seq) {
    const urls = this.assetUrls(asset);
    const attempt = () => new Promise(resolve => {
      let live = 0, over = false; const started = new Set(), timers = [];
      const fin = r => { if (over) return; over = true; timers.forEach(clearTimeout); resolve(r); };
      const go = u => {
        if (over || started.has(u)) return; started.add(u); live++;
        this.load(u).then(im => { live--; if (im) fin({ u, im }); else if (live === 0) { const next = urls.find(x => !started.has(x)); if (next) go(next); else fin(null); } });
      };
      go(urls[0]);
      timers.push(setTimeout(() => urls.slice(1).forEach(go), 4500), setTimeout(() => fin(null), 16000));
    });
    for (let round = 0; seq === this.showSeq; round++) {
      const r = await attempt(); if (r || seq !== this.showSeq) return r;
      await new Promise(res => setTimeout(res, Math.min(6000, 700 * (round + 1))));
    }
    return null;
  }
  setLoading(on) {
    clearTimeout(this.loadT);
    if (!on) { this.vp.classList.remove('loading'); return; }
    this.loadT = setTimeout(() => this.vp.classList.add('loading'), 600);
  }
  /** finish a running cross-fade at once (the player moved on before it ended) */
  commitFade() {
    if (this.fadeT) { clearTimeout(this.fadeT); this.fadeT = 0; }
    if (this.img2.getAttribute('src') && +getComputedStyle(this.img2).opacity > 0.02) {
      this.img.src = this.img2.src; this.curUrl = this.img2.src;
      this.img2.style.transition = 'none'; this.img2.style.opacity = 0; this.img2.classList.remove('arrive'); void this.img2.offsetWidth; this.img2.style.transition = '';
    }
    this.img.style.opacity = 1;
  }
  /** a picture must always be on screen once the place is known: bring it back if the phone dropped it or a switch went wrong */
  ensureShown() {
    if (!this.node || this.vp.offsetParent === null || document.hidden) return;
    if (this.pending) return;
    const ok = this.img.getAttribute('src') && this.img.complete && this.img.naturalWidth > 0;
    if (!ok || !this.curUrl) { this.show(this.node, true); return; }
    if (this.img.style.opacity === '0' && !this.fadeT) this.img.style.opacity = 1;
  }

  async show(node, instant = false, how = null) {
    const seq = ++this.showSeq; this.node = node; this.pending = true;
    this.commitFade();
    this.renderPresenceVisuals();   // clear figures of the previous place before the new frame arrives
    this.setLoading(true);
    const got = await this.loadScene(node.asset, seq);
    if (seq !== this.showSeq || !got) return;   // another place was chosen meanwhile: that call finishes the job
    this.setLoading(false);
    const url = got.im.src;
    // the stage follows the real shape of the picture (every picture is 16:9 today, but never squeeze one that is not)
    const nw = got.im.naturalWidth, nh = got.im.naturalHeight;
    if (nw && nh && Math.abs(nh / nw - this.ih / this.iw) > 0.004) { this.ih = Math.round(this.iw * nh / nw); this.stage.style.height = this.ih + 'px'; }
    this.setFx(node.fx);
    const bg = document.getElementById('scene-bg'); if (bg) bg.style.backgroundImage = `url(${url})`;
    this.extUrl = url; this.ext();
    if (instant || !this.curUrl) { this.img.src = url; this.curUrl = url; this.img.style.opacity = 1; this.img2.style.opacity = 0; }
    else {
      // the new picture comes in over the old one (which stays solid underneath, so the screen never dips to dark), with a push from the side the player went
      const im2 = this.img2;
      im2.classList.remove('arrive'); im2.style.transition = 'none'; im2.style.opacity = 0;
      const o = how && how.at ? how.at : [0.5, 0.55], dx = how && how.dir ? how.dir : 0;
      im2.style.transformOrigin = `${o[0] * 100}% ${o[1] * 100}%`; im2.style.setProperty('--arr-dx', dx * 1.6 + '%');
      im2.src = url; void im2.offsetWidth; im2.style.transition = '';
      im2.classList.add('arrive'); im2.style.opacity = 1;
      this.img.classList.add('recede'); this.img.style.transformOrigin = im2.style.transformOrigin;
      await new Promise(r => { this.fadeT = setTimeout(r, 560); });
      this.fadeT = 0; this.img.classList.remove('recede');
      if (seq !== this.showSeq) return;
      this.img.src = url; this.curUrl = url;
      try { await Promise.race([this.img.decode(), new Promise(r => setTimeout(r, 250))]); } catch (e) { /* same picture, already decoded */ }
      if (seq !== this.showSeq) return;
      im2.style.transition = 'none'; im2.style.opacity = 0; im2.classList.remove('arrive'); void im2.offsetWidth; im2.style.transition = '';
    }
    this.zoom = 1; this.fit(false, node.focusX ?? 0.5);
    this.renderWritings(node);
    this.dwellDone = this.dwellDone || {};
    this.pending = false;
    this.preloadNeighbours(node);
  }
  /** phone, portrait: the room is a strip; the empty bands above and below carry on the picture (soft, mirrored, faded) instead of plain dark */
  ext() {
    let box = document.getElementById('scene-ext');
    if (!box) {
      box = document.createElement('div'); box.id = 'scene-ext'; box.setAttribute('aria-hidden', 'true');
      box.innerHTML = '<i class="ex-t"></i><i class="ex-b"></i>'; this.vp.insertBefore(box, this.stage);
    }
    const W = this.vp.clientWidth, H = this.vp.clientHeight, w = this.iw * this.s, h = this.ih * this.s;
    const on = this.phone() && this.zoom <= 1.001 && w > 0 && w <= W + 1 && this.ty > 4 && !!this.extUrl;
    box.style.display = on ? 'block' : 'none'; if (!on) return;
    const t = box.firstChild, b = box.lastChild, bt = Math.min(this.ty, h * 0.9), bb = Math.min(H - (this.ty + h), h * 0.9);
    const img = `url(${this.extUrl})`;
    Object.assign(t.style, { left: this.tx + 'px', width: w + 'px', top: (this.ty - bt) + 'px', height: bt + 'px', backgroundImage: img, backgroundSize: `${w}px ${h}px`, backgroundPosition: '0 0' });
    Object.assign(b.style, { left: this.tx + 'px', width: w + 'px', top: (this.ty + h) + 'px', height: Math.max(0, bb) + 'px', backgroundImage: img, backgroundSize: `${w}px ${h}px`, backgroundPosition: '0 100%' });
  }
  preloadNeighbours(node) {
    // quietly, one after another, so a slow network is not choked; the pictures stay in the cache for the next step
    const urls = []; for (const e of node.exits) { const n = this.g.nodes[e.to]; if (n) urls.push(this.assetUrl(n.asset)); }
    (async () => { for (const u of urls) { if (this.node !== node) return; await this.load(u); await new Promise(r => setTimeout(r, 60)); } })();
  }
  setLighting(mode) { this.stage.className = mode; }
  /** ambient motion for a node: snow, dust motes, embers, a draught of light; light-weight CSS particles */
  setFx(fx) {
    let box = document.getElementById('ambient');
    if (!box) { box = document.createElement('div'); box.id = 'ambient'; box.setAttribute('aria-hidden', 'true'); this.vp.insertBefore(box, this.ring); }
    const key = fx || '';
    if (box.dataset.fx === key) return;
    box.dataset.fx = key; box.innerHTML = '';
    if (!key) return;
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    const R = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
    for (const kind of key.split(/\s+/)) {
      const n = { snow: small ? 34 : 70, dust: small ? 10 : 18, embers: small ? 6 : 12, draft: 1, flicker: 1, steam: small ? 5 : 9, moon: small ? 1 : 2 }[kind] || 0;
      for (let i = 0; i < n; i++) {
        const p = document.createElement('i'); p.className = 'p ' + kind;
        p.style.cssText = `--x:${R(0, 100)}%;--y:${R(0, 100)}%;--s:${R(0.5, 1.4)};--d:${R(kind === 'snow' ? 7 : 9, kind === 'snow' ? 16 : 22)}s;--dl:-${R(0, 20)}s;--dx:${R(-40, 40)}px`;
        box.appendChild(p);
      }
    }
  }

  // ---------- geometry ----------
  phone() { return matchMedia(PHONE_Q).matches; }
  base() {
    const W = this.vp.clientWidth, H = this.vp.clientHeight, cover = Math.max(W / this.iw, H / this.ih);
    // a phone shows the whole room by default; «Крупная картинка» fills the screen instead (and the room is turned by a finger)
    return this.phone() && !(this.g && this.g.settings && this.g.settings.fillPhone) ? Math.min(W / this.iw, H / this.ih) : cover;
  }
  /** the scale that counts as "normal" for close looks: on a desktop the base; on a phone not more than 2.2 times the whole-room fit */
  ref() {
    const W = this.vp.clientWidth, H = this.vp.clientHeight, cover = Math.max(W / this.iw, H / this.ih), b = this.base();
    return this.phone() ? Math.min(cover, b * 2.2) : b;
  }
  maxZoom() { return 3 * this.ref() / this.base(); }
  fit(keep, focusX = 0.5) {
    const W = this.vp.clientWidth, H = this.vp.clientHeight;
    if (!(W > 0 && H > 0)) return;   // the screen is hidden right now: the next real size fits it
    if (!(this.s > 0) || !isFinite(this.tx) || !isFinite(this.ty)) keep = false;
    const cx = keep ? (W / 2 - this.tx) / this.s / this.iw : focusX;
    const cy = keep ? (H / 2 - this.ty) / this.s / this.ih : 0.5;
    this.s = this.base() * this.zoom;
    this.stage.style.width = this.iw + 'px'; this.stage.style.height = this.ih + 'px';
    this.tx = W / 2 - cx * this.iw * this.s; this.ty = H / 2 - cy * this.ih * this.s;
    this.clamp(); this.apply();
  }
  clamp() {
    const W = this.vp.clientWidth, H = this.vp.clientHeight, w = this.iw * this.s, h = this.ih * this.s;
    // a picture smaller than the screen (the whole room on a phone) stays centred; a bigger one pans within its edges
    this.tx = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, this.tx));
    this.ty = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, this.ty));
  }
  apply() {
    this.stage.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.s})`; this.stage.style.setProperty('--inv', (1 / this.s).toFixed(4));
    if (this.paintDoneMarks) this.paintDoneMarks();
    // small writings are sharp only from close up (the «Осмотреть» zoom, a pinch or the wheel)
    this.vp.classList.toggle('close', this.isClose());
    // phone: where the picture ends (edge arrows sit in the free space below it) and where the labels go
    if (this.phone()) document.documentElement.style.setProperty('--sc-b', Math.round(this.ty + this.ih * this.s) + 'px');
    this.placeSpots(); this.ext(); this.queueLayout();
  }
  /** the round arrows over the picture live on the screen, not inside the scaled picture: always the same size, always above the subtitles, taps never lost */
  placeSpots() {
    for (const o of this.spots) { o.el.style.left = Math.round(this.tx + o.x * this.iw * this.s) + 'px'; o.el.style.top = Math.round(this.ty + o.y * this.ih * this.s) + 'px'; }
  }
  queueLayout() { if (this.layT) return; this.layT = requestAnimationFrame(() => { this.layT = 0; this.layoutArrows(); }); }
  isClose() { return this.s >= this.ref() * CLOSE_ZOOM - 0.001; }
  /** «Осмотреть»: glide in to a close look around the middle of the view (or back out) */
  lookMode(on) {
    const r = this.vp.getBoundingClientRect();
    const al = document.getElementById('arrow-layer');
    this.stage.classList.add('glide'); al && al.classList.add('glide'); clearTimeout(this.glideT);
    this.glideT = setTimeout(() => { this.stage.classList.remove('glide'); al && al.classList.remove('glide'); }, 700);
    this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, on ? Math.max(LOOK_ZOOM * this.ref() / this.base(), this.zoom) : 1);
  }
  // ---------- writings: data-driven inscriptions placed on the picture (locations.json node.writings) ----------
  renderWritings(node) {
    const layer = document.getElementById('writing-layer'); if (!layer) return;
    layer.innerHTML = '';
    for (const w of node.writings || []) {
      const d = document.createElement('div');
      d.className = 'writ w-' + (w.style || 'ink') + (this.g.s.read && this.g.s.read[w.id] ? ' read' : '');
      d.dataset.id = w.id;
      Object.assign(d.style, { left: w.at[0] * 100 + '%', top: w.at[1] * 100 + '%', width: (w.w || 0.12) * 100 + '%', fontSize: (w.size || 9) + 'px', transform: `translate(-50%, -50%) rotate(${w.rot || 0}deg)` });
      d.textContent = w.text;
      layer.appendChild(d);
    }
  }
  hitWriting(x, y) {
    const n = this.node; if (!n || !n.writings) return null;
    for (const w of n.writings) {
      const e = document.querySelector(`#writing-layer .writ[data-id="${w.id}"]`); if (!e) continue;
      const r = e.getBoundingClientRect(), pad = 10;
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return w;
    }
    return null;
  }
  toImage(x, y) { const r = this.vp.getBoundingClientRect(); return { u: (x - r.left - this.tx) / (this.iw * this.s), v: (y - r.top - this.ty) / (this.ih * this.s) }; }
  /** image UV (0..1) to viewport/screen pixels; tracks the current fit, pan and zoom */
  toScreen(u, v) {
    const r = this.vp.getBoundingClientRect();
    return { x: r.left + this.tx + u * this.iw * this.s, y: r.top + this.ty + v * this.ih * this.s };
  }
  hotspotScreen(hs) {
    if (!hs || !hs.shape || !hs.shape.xywh) return null;
    const [x, y, w, h] = hs.shape.xywh;
    const a = this.toScreen(x, y), b = this.toScreen(x + w, y + h);
    return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, u: x + w / 2, v: y + h / 2, uv: [x, y, w, h] };
  }
  /** dimmed checks on exhausted hotspots, sitting on the stage so they track fit/scale on a phone */
  paintDoneMarks() {
    let box = document.getElementById('done-marks');
    if (!box) {
      box = document.createElement('div'); box.id = 'done-marks'; box.setAttribute('aria-hidden', 'true');
      this.stage.appendChild(box);
    }
    box.innerHTML = '';
    const g = this.g; if (!g || !this.node) return;
    const list = (g.hsByNode && g.hsByNode[this.node.id] || (g.hotspots || []).filter(h => h.node === this.node.id)).filter(h => h.onClick && h.onClick.inspect && (!h.activeWhen || g.cond(h.activeWhen)));
    for (const h of list) {
      const obj = h.onClick.inspect;
      const done = g.alreadyDone && g.alreadyDone(obj);
      if (!done || !h.shape || !h.shape.xywh) continue;
      const [x, y, w, hgt] = h.shape.xywh;
      const m = document.createElement('i');
      m.className = 'hs-done k-' + (done.kind || 'empty');
      Object.assign(m.style, { left: (x + w / 2) * 100 + '%', top: (y + hgt / 2) * 100 + '%' });
      m.title = done.text || '';
      box.appendChild(m);
    }
  }
  zoomAt(x, y, z) {
    const r = this.vp.getBoundingClientRect(); const px = x - r.left, py = y - r.top;
    const nz = Math.min(this.maxZoom(), Math.max(1, z)); const ns = this.base() * nz;
    this.tx = px - (px - this.tx) * ns / this.s; this.ty = py - (py - this.ty) * ns / this.s;
    this.zoom = nz; this.s = ns; this.clamp(); this.apply();
  }
  pan(dx, dy) { this.tx += dx; this.ty += dy; this.clamp(); this.apply(); }

  hit(x, y) {
    const { u, v } = this.toImage(x, y);
    const list = (this.g.hsByNode[this.node.id] || []).filter(h => !h.activeWhen || this.g.cond(h.activeWhen));
    // a small object lying on a bigger one (a scrap between logs, a box on a chest) wins the tap
    let best = null, area = Infinity;
    for (const h of list) {
      const [hx, hy, hw, hh] = h.shape.xywh;
      if (u >= hx && u <= hx + hw && v >= hy && v <= hy + hh && hw * hh < area) { best = h; area = hw * hh; }
    }
    return best;
  }
  /** For listening: prefer a hotspot that can echo, even if a smaller object lies on top of it. */
  hitEcho(x, y) {
    const { u, v } = this.toImage(x, y);
    const list = (this.g.hsByNode[this.node.id] || []).filter(h => !h.activeWhen || this.g.cond(h.activeWhen));
    const under = list.filter(h => { const [hx, hy, hw, hh] = h.shape.xywh; return u >= hx && u <= hx + hw && v >= hy && v <= hy + hh; });
    return under.find(h => h.echo) || under[0] || null;
  }

  // ---------- input ----------
  bind() {
    const vp = this.vp;
    vp.addEventListener('pointerdown', e => {
      vp.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
      if (this.pointers.size === 1) {
        this.moved = false;
        const hs = this.hitEcho(e.clientX, e.clientY);
        clearTimeout(this.holdTimer);
        clearTimeout(this.ringTimer);
        this.ringTimer = setTimeout(() => { if (!this.moved) this.showRing(e.clientX, e.clientY); }, 250);
        this.holdTimer = setTimeout(() => { if (!this.moved) { this.held = true; this.hideRing(); this.h.onHold(hs); } }, HOLD_MS);
        this.held = false;
      } else if (this.pointers.size === 2) {
        clearTimeout(this.holdTimer); this.hideRing(); this.moved = true;
        const [a, b] = [...this.pointers.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this.zoom };
      }
    });
    vp.addEventListener('pointermove', e => {
      const p = this.pointers.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') this.hover(e.clientX, e.clientY); return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(p.x - p.sx, p.y - p.sy) > TAP_MOVE) { this.moved = true; clearTimeout(this.holdTimer); this.hideRing(); }
      if (this.pointers.size === 1 && this.moved) { vp.classList.add('grabbing'); this.pan(dx, dy); }
      else if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, this.pinch.z * d / this.pinch.d);
      }
    });
    const up = e => {
      const p = this.pointers.get(e.pointerId); if (!p) return;
      this.pointers.delete(e.pointerId);
      vp.classList.remove('grabbing');
      clearTimeout(this.holdTimer); this.hideRing();
      if (this.pointers.size < 2) this.pinch = null;
      if (e.type === 'pointercancel') return;
      const dt = performance.now() - p.t;
      if (!this.moved && !this.held && dt < TAP_MS + 600 && this.pointers.size === 0) {
        const now = performance.now();
        if (this.lastTap && now - this.lastTap.t < 300 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30) {
          clearTimeout(this.tapTimer); this.lastTap = null;
          this.zoomAt(e.clientX, e.clientY, this.zoom > 1.2 ? 1 : 2.2 * this.ref() / this.base()); return;
        }
        this.lastTap = { t: now, x: e.clientX, y: e.clientY };
        const hs = this.hit(e.clientX, e.clientY);
        // small delay so a double tap (zoom) does not also open an object
        this.tapTimer = setTimeout(() => this.h.onTap(hs, e.clientX, e.clientY), hs ? 180 : 0);
      }
    };
    vp.addEventListener('pointerup', up); vp.addEventListener('pointercancel', up);
    vp.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(e.clientX, e.clientY, this.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
    vp.addEventListener('pointerleave', () => { vp.classList.remove('over'); clearTimeout(this.dwellTimer); });
    vp.addEventListener('keydown', e => {
      const step = 60;
      if (e.key === 'ArrowLeft') this.pan(step, 0); else if (e.key === 'ArrowRight') this.pan(-step, 0);
      else if (e.key === 'ArrowUp') this.pan(0, step); else if (e.key === 'ArrowDown') this.pan(0, -step);
    });
  }
  hover(x, y) {
    if (this.g.settings?.clean) { this.vp.classList.remove('over'); return; }
    const hs = this.hit(x, y);
    this.vp.classList.toggle('over', !!hs);
    this.vp.classList.toggle('use', !!hs && !!this.g.s.hand);
    this.vp.classList.toggle('go', !!hs && !!hs.onClick.go);
    if (hs !== this.hoverHs) {
      this.hoverHs = hs; clearTimeout(this.dwellTimer);
      if (hs && hs.dwell && !this.dwellDone[hs.id]) this.dwellTimer = setTimeout(() => { this.dwellDone[hs.id] = true; this.h.onDwell(hs); }, DWELL_MS);
    }
  }
  showRing(x, y) { const r = this.vp.getBoundingClientRect(); this.ring.style.left = (x - r.left) + 'px'; this.ring.style.top = (y - r.top) + 'px'; this.ring.classList.remove('hidden'); this.ring.style.animation = 'none'; void this.ring.offsetWidth; this.ring.style.animation = ''; }
  hideRing() { clearTimeout(this.ringTimer); this.ring.classList.add('hidden'); }

  // ---------- navigation arrows ----------
  renderArrows(exits) {
    const layer = document.getElementById('arrow-layer'), edges = document.getElementById('edge-arrows');
    layer.innerHTML = ''; edges.innerHTML = ''; this.spots = [];
    let i = 0;
    for (const e of exits) {
      const a = e.arrow || { edge: 'back' };
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.to = e.to; b.setAttribute('aria-label', e.label + (e.locked ? ' (закрыто)' : ''));
      b.title = e.label; b.style.setProperty('--i', i++);
      b.innerHTML = '<span class="chev" aria-hidden="true"></span><span class="lbl"></span>';
      b.querySelector('.lbl').textContent = e.label;
      this.bindArrow(b, e);
      if (a.spot) {
        b.className = 'arrow spot' + (e.locked ? ' locked' : '');
        layer.appendChild(b); this.spots.push({ el: b, x: a.spot[0], y: a.spot[1] });
      } else {
        b.className = 'arrow edge ' + a.edge + (e.locked ? ' locked' : '');
        edges.appendChild(b);
      }
    }
    this.placeSpots(); this.queueLayout();
  }
  /** one tap handler for every arrow: a press and a release on it (a finger may slide a little), with the plain click as a backup; one go per tap */
  bindArrow(b, e) {
    let st = null, up = 0; b._exit = e;
    b.addEventListener('pointerdown', ev => { ev.stopPropagation(); st = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; });
    b.addEventListener('pointerup', ev => {
      const s0 = st; st = null;
      if (!(s0 && s0.id === ev.pointerId && Math.hypot(ev.clientX - s0.x, ev.clientY - s0.y) < 32)) return;
      ev.stopPropagation(); up = this.lastNav = performance.now();
      const t = this.nearestArrow(ev.clientX, ev.clientY) || b;   // tap areas may touch each other: the arrow whose ring is closest gets the tap
      this.h.onArrow(t._exit.to, t);
    });
    b.addEventListener('pointercancel', () => { st = null; });
    // the click that follows a tap lands on whatever arrow now sits under the finger (the new place's arrows are drawn at once): only a real click (keyboard, or no pointer events) goes
    b.addEventListener('click', () => { const t = performance.now(); if (t - up > 700 && (!this.lastNav || t - this.lastNav > 700)) this.h.onArrow(e.to, b); });
  }
  nearestArrow(x, y) {
    let best = null, bd = 1e9;
    for (const a of document.querySelectorAll('#nav .arrow')) {
      const c = a.querySelector('.chev').getBoundingClientRect(), d = Math.hypot(x - (c.left + c.width / 2), y - (c.top + c.height / 2));
      if (d < bd) { bd = d; best = a; }
    }
    return bd <= 34 ? best : null;
  }
  /** phone: arrow names sit beside their arrows, inside the screen, never over another label or arrow (flip the side, clamp, nudge) */
  layoutArrows() {
    const list = [...document.querySelectorAll('#arrow-layer .arrow, #edge-arrows .arrow')];
    const phone = this.phone();
    for (const b of list) { const l = b.querySelector('.lbl'); if (!l) continue; if (!phone) { l.style.left = l.style.top = l.style.maxWidth = ''; l.style.removeProperty('--set'); l.classList.remove('placed'); } }
    if (!phone || !list.length) return;
    const W = window.innerWidth, H = window.innerHeight, M = 4;
    const hud = document.getElementById('hud'), fab = document.getElementById('fab');
    const top = Math.max(M, hud ? hud.getBoundingClientRect().bottom + 2 : M);
    const obs = [];
    const R = (x, y, w, h) => ({ l: x, t: y, r: x + w, b: y + h });
    const hit = (a, c, g = 2) => a.l < c.r + g && a.r > c.l - g && a.t < c.b + g && a.b > c.t - g;
    const area = (a, c) => Math.max(0, Math.min(a.r, c.r) - Math.max(a.l, c.l)) * Math.max(0, Math.min(a.b, c.b) - Math.max(a.t, c.t));
    if (fab && getComputedStyle(fab).display !== 'none') { const f = fab.getBoundingClientRect(); obs.push({ l: f.left, t: f.top, r: f.right, b: f.bottom }); }
    const items = list.map(b => {
      const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, k = b.querySelector('.chev').getBoundingClientRect();
      const c = R(k.left, k.top, k.width, k.height); obs.push(c);
      return { b, r, cx, cy, c, l: b.querySelector('.lbl') };
    });
    for (const it of items) { it.l.style.maxWidth = (W - 2 * M) + 'px'; it.l.style.left = '0px'; it.l.style.top = '0px'; }
    // upper arrows first, so a lower one flips when it has to
    items.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
    for (const it of items) {
      const lb = it.l.getBoundingClientRect(), w = lb.width, h = lb.height, g = 3, c = it.c;
      const cl = x => Math.min(W - M - w, Math.max(M, x)), ct = y => Math.min(H - M - h, Math.max(top, y));
      const edge = it.b.classList.contains('edge'), back = it.b.classList.contains('back');
      const below = R(cl(it.cx - w / 2), c.b + g, w, h), above = R(cl(it.cx - w / 2), c.t - g - h, w, h);
      const right = R(c.r + g, ct(it.cy - h / 2), w, h), left = R(c.l - g - w, ct(it.cy - h / 2), w, h);
      let order = back ? [right, above, below, left] : edge ? [below, above, it.cx < W / 2 ? right : left, it.cx < W / 2 ? left : right] : [below, above, right, left];
      // shifted variants along the edge of the arrow, for crowded corners
      for (const dx of [-0.5, 0.5]) { order.push(R(cl(it.cx - w / 2 + dx * (w + 20)), c.b + g, w, h), R(cl(it.cx - w / 2 + dx * (w + 20)), c.t - g - h, w, h)); }
      const own = () => true;
      const clear = p => p.l >= M - .5 && p.r <= W - M + .5 && p.t >= top - .5 && p.b <= H - M + .5 && !obs.filter(own).some(o => hit(p, o));
      let pick = order.find(clear);
      if (!pick) { let best = 1e9; for (const p of order) { const a = obs.filter(own).reduce((s, o) => s + area(p, o), 0); if (a < best) { best = a; pick = p; } } }
      obs.push(pick);
      it.l.style.left = Math.round(pick.l - it.r.left) + 'px'; it.l.style.top = Math.round(pick.t - it.r.top) + 'px'; it.l.classList.add('placed');
    }
  }

  // ---------- presences ----------
  renderPresenceVisuals() { this.pl.innerHTML = ''; }
  presenceVisual(p, durMs) {
    const v = p.visual; if (!v || v === 'none') return;
    const showOn = v.node || (p.at && p.at.node) || null;
    if (showOn && showOn !== this.node.id) return;
    const el = document.createElement('div');
    el.className = 'pv ' + v.type;
    const [x, y, w, h] = v.xywh;
    Object.assign(el.style, { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' });
    this.pl.appendChild(el);
    requestAnimationFrame(() => el.classList.add('on'));
    setTimeout(() => { el.classList.remove('on'); setTimeout(() => el.remove(), 2000); }, durMs);
  }
}
