// The journal (0.5): everything the player did and heard, newest first, in game time. Kept in the save.
// Filters: all, actions (looks, moves, finds, things, writings read), voices (overheard lines, presences).
import { el, openSheet } from './common.js';

const KIND = { voice: 'Слышно', act: 'Действие', go: 'Переход', find: 'Находка', item: 'Вещи' };
const TABS = [['all', 'Всё', null], ['act', 'Действия', ['act', 'go', 'find', 'item']], ['voice', 'Голоса', ['voice']]];

export function openJournal(app, tab = 'all') {
  const g = app.game;
  const wrap = el('div', { class: 'journal' });
  wrap.append(el('h2', {}, 'Журнал'));
  const tabs = el('div', { class: 'j-tabs', role: 'tablist' });
  const list = el('ol', { class: 'j-list', reversed: true });
  const draw = t => {
    tab = t;
    tabs.querySelectorAll('.j-tab').forEach(b => { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', b.dataset.tab === t ? 'true' : 'false'); });
    const kinds = TABS.find(x => x[0] === t)[2];
    const rows = g.s.log.filter(e => e.k !== 'btn' && (!kinds || kinds.includes(e.k))).slice(-400).reverse();
    list.innerHTML = '';
    if (!rows.length) list.append(el('li', { class: 'j-empty' }, 'Пока пусто.'));
    let lastT = null;
    for (const e of rows) {
      const time = g.timeStr(e.t);
      list.append(el('li', { class: 'j-row j-' + e.k },
        el('span', { class: 'j-time' + (time === lastT ? ' same' : '') }, time),
        el('span', { class: 'j-kind' }, KIND[e.k] || ''),
        el('span', { class: 'j-text' }, e.w ? el('span', { class: 'j-who' }, e.w + ': ') : null, e.x)));
      lastT = time;
    }
  };
  for (const [id, label] of TABS) tabs.append(el('button', { class: 'j-tab', type: 'button', role: 'tab', 'data-tab': id, onclick: () => draw(id) }, label));
  wrap.append(tabs, list);
  draw(tab);
  const redraw = () => { if (list.isConnected) draw(tab); };
  app._journalRedraw = redraw;
  openSheet(wrap, { onClose: () => { app._journalRedraw = null; } });
}
