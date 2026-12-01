// Pictures for clues and items: crops of the scene where a clue was found, item photos, or simple symbols.
const SYM = {
  ear: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M22 40c0-8 2-10 6-14s6-6 6-11c0-6-5-9-10-9s-10 4-10 11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M28 18c3 0 5 2 5 5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M22 40c0 6-3 9-6 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M42 22c3 3 4 6 4 10s-1 7-4 10M48 16c5 4 7 10 7 16s-2 12-7 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  voice: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M10 20h30a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6H24l-9 8v-8h-5a6 6 0 0 1-6-6V26a6 6 0 0 1 6-6z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M50 24c3 2 4 5 4 8s-1 6-4 8M56 18c4 4 6 9 6 14s-2 10-6 14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  thought: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="20" cy="26" r="9" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="44" cy="26" r="9" fill="none" stroke="currentColor" stroke-width="3"/><path d="M29 26h6M32 36v16M24 52h16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  paper: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M16 8h24l10 10v38H16z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M22 26h20M22 34h20M22 42h14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  quill: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M50 8C30 14 20 30 16 52l4 2c4-8 8-14 14-18-4-1-7-1-10 0 8-4 14-10 18-18-4 2-7 3-10 3 8-3 14-7 18-13z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>',
};
export const symbol = name => SYM[name] || SYM.paper;

/** CSS for showing a rect of a 16:9 scene image inside a box of the given aspect (w/h). */
export function cropStyle(url, xywh, boxAspect = 16 / 9, pad = 1.35, minFrac = 0.18) {
  const [x, y, w, h] = xywh;
  // work in pixels of a 16:9 frame (1 x 9/16), keep the box aspect
  const H = 9 / 16;
  let cw = Math.max(w * pad, h * H * pad * boxAspect, minFrac);
  cw = Math.min(1, cw);
  let ch = (cw / boxAspect) / H;           // as a fraction of image height
  if (ch > 1) { ch = 1; cw = Math.min(1, boxAspect * H); }
  const cx = Math.min(1 - cw / 2, Math.max(cw / 2, x + w / 2)), cy = Math.min(1 - ch / 2, Math.max(ch / 2, y + h / 2));
  return {
    backgroundImage: `url(${url})`,
    backgroundSize: `${100 / cw}% ${100 / ch}%`,
    backgroundPosition: `${cw >= 1 ? 0 : ((cx - cw / 2) / (1 - cw)) * 100}% ${ch >= 1 ? 0 : ((cy - ch / 2) / (1 - ch)) * 100}%`,
  };
}

/** Where does every clue come from? Built once from the case pack. */
export function buildClueSources(g) {
  const src = {};
  const hsOf = {};
  for (const h of g.p.hotspots.hotspots) if (h.onClick.inspect && !hsOf[h.onClick.inspect]) hsOf[h.onClick.inspect] = h;
  const put = (id, v) => { if (id && !src[id]) src[id] = v; };
  for (const o of g.p.items.objects) {
    const h = hsOf[o.id];
    const at = h ? { kind: 'crop', node: h.node, xywh: h.shape.xywh } : null;
    const lists = [o.clues, o.lupa && o.lupa.clues, ...(o.actions || []).flatMap(a => [a.clues, ...(a.variants || []).map(v => v.clues)])];
    for (const S of Object.values(o.states || {})) lists.push(S.clues, ...(S.actions || []).flatMap(a => [a.clues, ...(a.variants || []).map(v => v.clues)]));
    for (const c of [o.container, ...Object.values(o.states || {}).map(s => s.container)].filter(Boolean)) for (const x of c.contents) {
      if (x.type === 'clue') put(x.id, x.examine && x.examine.paper ? { kind: 'symbol', sym: 'paper' } : at);
    }
    for (const ex of [o.examine, ...Object.values(o.states || {}).map(s => s.examine)].filter(Boolean)) if (ex.back && ex.back.clue) put(ex.back.clue, ex.img ? { kind: 'item', img: ex.img } : { kind: 'symbol', sym: 'paper' });
    for (const l of lists) for (const id of l || []) put(id, at);
  }
  for (const c of Object.values(g.clueDefs)) {
    if (c.card.type === 'echo') src[c.id] = { kind: 'symbol', sym: 'ear' };
    else if (c.card.type === 'sound') src[c.id] = { kind: 'symbol', sym: 'voice' };
    else if (c.card.type === 'obs') src[c.id] = { kind: 'symbol', sym: 'thought' };
    else if (!src[c.id]) src[c.id] = { kind: 'symbol', sym: 'paper' };
  }
  return src;
}

/** Fill a box element with the picture of a card (clue, voice note, item). */
export function paintCard(app, box, id) {
  const g = app.game;
  box.innerHTML = ''; box.style.backgroundImage = '';
  if (id.startsWith('voice.')) { box.innerHTML = symbol('voice'); box.classList.add('sym'); return; }
  if (id.startsWith('note.')) { box.innerHTML = symbol('quill'); box.classList.add('sym'); return; }
  const s = app.clueSrc[id] || { kind: 'symbol', sym: id.startsWith('voice.') ? 'voice' : 'quill' };
  if (s.kind === 'crop') Object.assign(box.style, cropStyle(app.sceneUrl(g.nodes[s.node].asset, true), s.xywh, box.dataset.aspect ? +box.dataset.aspect : 4 / 3));
  else if (s.kind === 'item') { box.style.backgroundImage = `url(${app.itemUrl(s.img, true)})`; box.style.backgroundSize = 'cover'; box.style.backgroundPosition = 'center'; }
  else { box.innerHTML = symbol(s.sym); box.classList.add('sym'); }
}
