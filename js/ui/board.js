// 1.1 board: a chain of reasoning questions. Each question offers exactly three clues; one of them fits.
// No threads between clues. The clue cards beside the chain are styled per level (case.json theme.card).
import { el, openSheet, toast, shake } from './common.js';
import { openFinale } from './finale.js';
import { paintCard } from './art.js';

export const TYPE_LABEL = { object: 'Предмет', text: 'Текст', echo: 'Отзвук', sound: 'Услышанное', obs: 'Вывод', note: 'Выписка', voice: 'Голос' };
const KIND = { object: 'polaroid', text: 'scrap', note: 'scrap', echo: 'sound', sound: 'sound', voice: 'sound', obs: 'index' };
export function cardKind(c) {
  const k = KIND[c.card.type] || 'scrap';
  if (k === 'scrap' && /билет|квитан|заклад|ярлык|расписк/i.test(c.card.title)) return 'ticket';
  return k;
}
const reduced = () => document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
let tab = 'q', detailsFor = null, justSolved = null;

export function openBoard(app) {
  const g = app.game;
  g.boardOpened();
  detailsFor = null; justSolved = null;
  const th = (app.theme && app.theme.card) || {};
  const wrap = el('div', { class: 'board b11 theme-' + (document.body.dataset.theme || 'petersburg') + ' bk-' + (th.kind || 'dossier') });
  for (const [k, v] of Object.entries(th.vars || {})) wrap.style.setProperty('--' + k, v);
  app.redrawBoard = () => draw(app, wrap);
  draw(app, wrap);
  openSheet(wrap, { full: true, onClose: () => { app.redrawBoard = null; g.save(); } });
}

function where(g, c) {
  const loc = c.location && g.locs[c.location] ? g.locs[c.location].title : '';
  const sub = c.card.where || '';
  return [loc, sub].filter(Boolean).join(', ');
}

function draw(app, wrap) {
  const g = app.game;
  const keepQ = wrap.querySelector('.bq-col') ? wrap.querySelector('.bq-col').scrollTop : 0;
  const keepC = wrap.querySelector('.bc-col') ? wrap.querySelector('.bc-col').scrollTop : 0;
  wrap.innerHTML = '';
  const qs = g.boardView(), solved = qs.filter(q => q.solved).length, settled = qs.filter(q => q.settled).length, acc = g.boardAccuracy();
  const cards = g.cards();
  const groups = g.groupsFound(), F = g.p.finale;
  const th = (app.theme && app.theme.card) || {};
  wrap.append(el('div', { class: 'board-head' },
    el('h2', {}, (app.theme && app.theme.board) || 'Доска'),
    el('div', { class: 'bh-prog', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(qs.length), 'aria-valuenow': String(solved), 'aria-label': 'Верных ответов' },
      el('span', { class: 'bh-bar', style: { width: (qs.length ? 100 * solved / qs.length : 0) + '%' } })),
    el('span', { class: 'small bh-stat' }, `Верно ${solved} из ${qs.length} (${acc.pct}%). Улик: ${g.clueCount()}. Узнано: ${F.requiredGroups.map(x => (groups.has(x) ? '✓ ' : '· ') + F.groupLabels[x]).join(', ')}.`),
    el('button', { class: 'pbtn primary small sign-btn', type: 'button', id: 'b-sign', onclick: () => openFinale(app) }, 'Подписать папку')));
  const tabs = el('div', { class: 'b-tabs', role: 'tablist' },
    el('button', { type: 'button', role: 'tab', class: 'b-tab' + (tab === 'q' ? ' on' : ''), 'aria-selected': String(tab === 'q'), id: 'b-tab-q', onclick: () => { tab = 'q'; draw(app, wrap); } }, `Вопросы ${solved}/${qs.length}`),
    el('button', { type: 'button', role: 'tab', class: 'b-tab' + (tab === 'c' ? ' on' : ''), 'aria-selected': String(tab === 'c'), id: 'b-tab-c', onclick: () => { tab = 'c'; draw(app, wrap); } }, `Улики ${cards.length}`));
  wrap.append(tabs);

  const body = el('div', { class: 'b-body tab-' + tab });
  // ---------- the chain of questions ----------
  const qcol = el('div', { class: 'bq-col', 'aria-label': 'Цепочка вопросов' });
  qcol.append(el('p', { class: 'small b-help' }, 'Ответьте на вопросы по порядку. Нажмите улику, которая отвечает на вопрос: выбор окончательный, перебрать три варианта нельзя. Ненайденные улики лежат рубашкой вверх.'));
  const list = el('ol', { class: 'bq-list' });
  const nextId = (qs.find(q => !q.settled) || {}).id;
  for (const q of qs) {
    const li = el('li', { class: 'bq' + (q.solved ? ' solved' : '') + (q.missed ? ' missed' : '') + (q.settled ? ' settled' : '') + (q.id === nextId ? ' next' : '') + (q.id === justSolved ? ' just' : ''), 'data-q': q.id });
    li.append(el('div', { class: 'bq-head' }, el('span', { class: 'bq-step', 'aria-hidden': 'true' }, String(q.step)), el('h3', { class: 'bq-prompt' }, q.prompt)));
    if (!q.settled) li.append(el('p', { class: 'bq-lead' }, q.lead));
    const opts = el('div', { class: 'bq-opts', role: 'group', 'aria-label': 'Три улики на выбор' });
    for (const o of q.options) {
      const chosen = q.settled && q.answer === o.id;
      const b = el('button', { type: 'button', class: 'bopt' + (o.found ? '' : ' down') + (chosen && q.solved ? ' right' : '') + (chosen && q.missed ? ' miss' : '') + (q.settled && !chosen ? ' dim' : ''), 'data-clue': o.id,
        'aria-label': o.found ? o.card.title : 'Улика ещё не найдена', disabled: (!o.found || q.settled) ? '' : null });
      if (o.found) {
        const pic = el('span', { class: 'bo-pic', 'data-aspect': '1.4' }); paintCard(app, pic, o.id);
        b.append(pic, el('span', { class: 'bo-t' }, o.card.title));
      } else b.append(el('span', { class: 'bo-back', 'aria-hidden': 'true' }), el('span', { class: 'bo-t' }, 'Ещё не найдено'));
      if (!q.settled && o.found) b.addEventListener('click', () => answer(app, wrap, q, o, b));
      opts.append(b);
    }
    li.append(opts);
    if (q.solved) li.append(el('p', { class: 'bq-concl' }, el('span', { class: 'stamp', 'aria-hidden': 'true' }, 'Сходится'), q.conclusion));
    else if (q.missed) li.append(el('p', { class: 'bq-concl bq-miss' }, el('span', { class: 'stamp miss', 'aria-hidden': 'true' }, 'Не то'), q.conclusion));
    list.append(li);
  }
  qcol.append(list);
  if (qs.length && settled === qs.length) qcol.append(el('p', { class: 'b-done' + (solved === qs.length ? '' : ' part') }, solved === qs.length ? 'Цепочка сложилась. Можно подписать папку.' : `Цепочка закрыта. Верно ${solved} из ${qs.length} (${acc.pct}%). Можно подписать папку.`));
  // ---------- the clue cards ----------
  const ccol = el('div', { class: 'bc-col', 'aria-label': 'Найденные улики' });
  ccol.append(el('p', { class: 'small b-help' }, cards.length ? `${th.label || 'Карточки'}: нажмите карточку, чтобы рассмотреть.` : 'Пока пусто. Найденные улики появятся здесь.'));
  const grid = el('div', { class: 'bc-grid' });
  const seen = g.s.board.seen || (g.s.board.seen = {});
  for (const c of cards) {
    const used = qs.some(q => q.settled && q.answer === c.id);
    const card = el('button', { type: 'button', class: 'ccard k-' + cardKind(c) + ' t-' + c.card.type + (seen[c.id] ? '' : ' fresh') + (used ? ' used' : '') + (c.chain ? ' chain' : ''), 'data-id': c.id, 'aria-label': c.card.title });
    const pic = el('span', { class: 'cc-pic', 'data-aspect': '1.6' }); paintCard(app, pic, c.id);
    card.append(...[pic, el('span', { class: 'cc-type' }, TYPE_LABEL[c.card.type] || 'Улика'), el('span', { class: 'cc-title' }, c.card.title),
      where(g, c) ? el('span', { class: 'cc-where' }, where(g, c)) : null,
      c.card.desc ? el('span', { class: 'cc-desc' }, c.card.desc) : (c.card.who ? el('span', { class: 'cc-desc' }, c.card.who) : null)].filter(Boolean));
    card.addEventListener('click', () => { detailsFor = c.id; app.audio.sfx('sfx.paper'); showDetails(app, wrap); });
    grid.append(card);
  }
  setTimeout(() => { for (const c of cards) seen[c.id] = true; }, 0);
  ccol.append(grid);
  body.append(qcol, ccol);
  wrap.append(body);
  wrap.append(el('div', { class: 'details hidden', id: 'b-details' }));
  if (detailsFor) showDetails(app, wrap);
  qcol.scrollTop = keepQ; ccol.scrollTop = keepC;
  if (justSolved) {
    const li = list.querySelector(`[data-q="${justSolved}"]`);
    justSolved = null;
    if (li && li.scrollIntoView) {
      const nx = list.querySelector('.bq.next');
      setTimeout(() => (nx || li).scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }), reduced() ? 0 : 650);
    }
  }
}

function answer(app, wrap, q, o, node) {
  const g = app.game;
  const r = g.answerBoard(q.id, o.id);
  if (r.none || r.already || r.notFound) return;
  if (!r.ok) {
    app.audio.sfx('sfx.nope'); shake(node); node.classList.add('wrong', 'nope', 'miss');
    justSolved = q.id;
    const go = () => { draw(app, wrap); if (r.done) { app.audio.sfx('sfx.chain'); const a = r.accuracy || g.boardAccuracy(); toast(a.correct === a.total ? 'Цепочка сложилась.' : `Цепочка закрыта. Точность ${a.pct}%.`, 2400, { kind: 'warn' }); } };
    if (reduced()) go(); else setTimeout(go, 520);
    return;
  }
  app.audio.sfx('sfx.solve');
  justSolved = q.id;
  node.classList.add('right', 'pinning');
  const go = () => { draw(app, wrap); if (r.done) { app.audio.sfx('sfx.chain'); const a = r.accuracy || g.boardAccuracy(); toast(r.allRight || a.correct === a.total ? 'Цепочка сложилась.' : `Цепочка закрыта. Точность ${a.pct}%.`, 2400, { kind: 'clue' }); } };
  if (reduced()) go(); else setTimeout(go, 520);
}

function showDetails(app, wrap) {
  const g = app.game, det = wrap.querySelector('#b-details'); if (!det) return;
  const c = g.cards().find(x => x.id === detailsFor);
  det.innerHTML = '';
  if (!c) { det.classList.add('hidden'); return; }
  det.classList.remove('hidden');
  const pic = el('span', { class: 'cpic big', 'data-aspect': '1.33' }); paintCard(app, pic, c.id);
  const meta = [TYPE_LABEL[c.card.type] || '', where(g, c), c.found && c.found.t != null ? g.timeStr(c.found.t) : ''].filter(Boolean).join(' · ');
  det.append(pic, el('div', { class: 'd-body' }, el('b', {}, c.card.title), c.card.desc ? el('p', { class: 'small' }, c.card.desc) : null,
    c.card.text ? el('p', { class: 'small' }, c.card.text) : null, c.card.who ? el('p', { class: 'small muted' }, c.card.who) : null, el('p', { class: 'small muted' }, meta)));
  det.append(el('button', { class: 'd-close', type: 'button', 'aria-label': 'Скрыть', onclick: () => { detailsFor = null; det.classList.add('hidden'); } }, '×'));
}
