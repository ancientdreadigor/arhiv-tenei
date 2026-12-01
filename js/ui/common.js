// Small DOM helpers, paper sheet modal, toasts, subtitles queue.
export const $ = s => document.querySelector(s);
export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) e.style.setProperty(sk, sv); else e.style[sk] = sv; } }
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let onCloseCb = null;
export function openSheet(content, { full = false, onClose = null } = {}) {
  const sh = $('#sheet'), body = $('#sheet-body');
  body.innerHTML = ''; body.append(content);
  sh.classList.toggle('full', full); sh.classList.remove('hidden'); document.body.classList.add('sheet-open');
  $('#sheet-card').scrollTop = 0;
  onCloseCb = onClose;
}
export function closeSheet() {
  const sh = $('#sheet'); if (sh.classList.contains('hidden')) return;
  sh.classList.add('hidden'); document.body.classList.remove('sheet-open'); $('#sheet-body').innerHTML = '';
  const cb = onCloseCb; onCloseCb = null; if (cb) cb();
}
export const sheetOpen = () => !$('#sheet').classList.contains('hidden');
export function initSheet() {
  $('#sheet-close').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
}

export function toast(text, ms = 2600, opt = {}) {
  const t = el('div', { class: 'toast' + (opt.kind ? ' ' + opt.kind : '') }, opt.img ? el('span', { class: 'ticon', style: { backgroundImage: `url(${opt.img})` } }) : null, el('span', {}, text));
  $('#toast').append(t);
  while ($('#toast').children.length > 3) $('#toast').firstChild.remove();
  requestAnimationFrame(() => t.classList.add('on'));
  setTimeout(() => { t.classList.remove('on'); setTimeout(() => t.remove(), 400); }, ms);
}
/** a small picture flies from a point to a HUD button (pocket or board), which then pulses */
export function fly(from, img, targetSel) {
  let target = $(targetSel); if (!target) return;
  if (!target.getClientRects().length && $('#fab')) target = $('#fab');
  const r0 = from && from.getBoundingClientRect ? from.getBoundingClientRect() : { left: innerWidth / 2 - 30, top: innerHeight / 2 - 30, width: 60, height: 60 };
  const r1 = target.getBoundingClientRect();
  const f = el('div', { class: 'flyer', style: { left: r0.left + r0.width / 2 - 28 + 'px', top: r0.top + r0.height / 2 - 28 + 'px', backgroundImage: img ? `url(${img})` : '' } });
  document.body.append(f);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    f.style.transform = `translate(${r1.left + r1.width / 2 - (r0.left + r0.width / 2)}px, ${r1.top + r1.height / 2 - (r0.top + r0.height / 2)}px) scale(.35)`;
    f.style.opacity = '.2';
  }));
  setTimeout(() => { f.remove(); pulse(target); }, 700);
}
export function pulse(node) { if (!node) return; node.classList.remove('pulse'); void node.offsetWidth; node.classList.add('pulse'); }
export function shake(node) { if (!node) return; node.classList.remove('shake'); void node.offsetWidth; node.classList.add('shake'); }
export function ripple(x, y, kind = '') {
  const layer = $('#fx-layer'); if (!layer) return;
  const r = layer.getBoundingClientRect();
  const d = el('div', { class: 'ripple ' + kind, style: { left: x - r.left + 'px', top: y - r.top + 'px' } });
  layer.append(d); setTimeout(() => d.remove(), 700);
}

// Subtitles: queue of {who, text, kind: thought|echo|presence|world, sfx}
export class Subs {
  constructor(audio) { this.box = $('#subs'); this.q = []; this.busy = false; this.audio = audio; this.box.addEventListener('click', () => this.skip()); }
  /** a voice heard in the place is itself the thing to take: tap the line and it goes to the board (no button) */
  tapLine(l, s) { if (this.onSave && !l.saved) this.onSave(l, s); else this.skip(); }
  /** 1.0: a line that is on screen or already waiting is never queued again (no doubled voices) */
  key(l) { return (l.who || '') + '|' + (l.text || '') + '|' + (l.sfx || ''); }
  push(lines) {
    const seen = new Set(this.q.map(l => this.key(l))); if (this.curLine) seen.add(this.key(this.curLine));
    lines = (lines || []).filter(l => { const k = this.key(l); if (seen.has(k)) return false; seen.add(k); return true; });
    if (!lines.length) return;
    // sounds of the place (echoes, presences) cut in front of the hero's own thoughts and tips
    const urgent = lines.some(l => l.kind === 'echo' || l.kind === 'presence');
    if (urgent && this.busy && (this.cur === 'thought' || this.cur === 'world')) {
      this.q = [...lines, ...this.q.filter(l => l.kind !== 'world')]; this.next(); return;
    }
    for (const l of lines) this.q.push(l);
    if (this.audio && this.audio.prefetchVoices) this.audio.prefetchVoices(lines.filter(l => l.who && l.text));
    if (!this.busy) this.next();
  }
  dur(l) { const n = (l.text || '').length; return Math.min(9000, Math.max(2300, 1500 + n * 55)); }
  next() {
    clearTimeout(this.timer);
    const l = this.q.shift();
    this.curLine = l || null;
    if (!l) { this.busy = false; this.box.innerHTML = ''; return; }
    this.busy = true; this.cur = l.kind;
    if (l.sfx && this.audio) this.audio.sfx(l.sfx);
    if (!l.text) { this.timer = setTimeout(() => this.next(), 900); return; }
    this.box.innerHTML = '';
    const s = el('div', { class: 'sub ' + (l.kind || '') }, l.who ? el('span', { class: 'who' }, l.who) : null, l.text);
    if ((l.kind === 'presence' || l.kind === 'echo') && this.onSave) {
      s.classList.add('takeable'); if (l.saved) s.classList.add('saved');
      s.addEventListener('click', e => { e.stopPropagation(); this.tapLine(l, s); });
    }
    this.box.append(s);
    // voiced presences and overheard voices: the subtitle stays until the voice has finished
    const vms = (l.kind === 'presence' || l.kind === 'echo') && this.audio && this.audio.voice ? this.audio.voice(l) : 0;
    this.timer = setTimeout(() => this.next(), Math.max(this.dur(l), vms + 500));
  }
  skip() { if (this.busy) { this.audio && this.audio.stopVoice && this.audio.stopVoice(); this.next(); } }
  clear() { this.q = []; this.audio && this.audio.stopVoice && this.audio.stopVoice(); this.next(); }
}
