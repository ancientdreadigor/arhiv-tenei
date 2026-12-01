// Document reader: "original" (pre-reform spelling, stylised) and modern spelling; pages; save a phrase to the board.
import { el, openSheet, toast } from './common.js';
import { toOld } from '../lib/ortho.js';

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function calendar(cal, old) {
  const box = el('div', { class: 'cal' });
  const T = s => old ? toOld(s) : s;
  for (let m = 0; m < 12; m++) {
    // Julian calendar date -> weekday: Julian = Gregorian - 12 days in the 19th century
    const first = new Date(Date.UTC(cal.year, m, 1 + 12));
    const wd = (first.getUTCDay() + 6) % 7;
    const days = [31, (cal.year % 4 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];
    const marks = (cal.marks[String(m + 1)] || []);
    const t = el('table');
    t.append(el('tr', {}, WD.map(d => el('td', {}, T(d)))));
    let row = el('tr'); for (let i = 0; i < wd; i++) row.append(el('td'));
    for (let d = 1; d <= days; d++) {
      row.append(el('td', { class: marks.includes(d) ? 'mk' : '' }, d));
      if ((wd + d) % 7 === 0) { t.append(row); row = el('tr'); }
    }
    t.append(row);
    box.append(el('div', { class: 'm' }, el('b', {}, T(MONTHS[m])), t));
  }
  box.append(el('div', { class: 'imp' }, T(cal.imprint)));
  return box;
}

export function openReader(app, docId, onBack) {
  const g = app.game, d = g.docs[docId];
  let page = 0, old = app.settings.oldSpelling;
  const wrap = el('div', { class: 'reader' });
  const draw = () => {
    wrap.innerHTML = '';
    const T = s => old ? toOld(s) : s;
    wrap.append(el('h2', {}, d.title));
    const tools = el('div', { class: 'doc-tools' });
    tools.append(el('button', { class: 'pbtn small' + (old ? ' on' : ''), onclick: () => { old = !old; app.settings.oldSpelling = old; app.saveSettings(); draw(); } }, old ? 'Старая орфография' : 'Современное написание'));
    if (d.pages && d.pages.length > 1) {
      tools.append(el('span', { class: 'pages' },
        el('button', { class: 'pbtn small', disabled: page === 0, onclick: () => { page--; draw(); } }, 'Назад'),
        `${page + 1} / ${d.pages.length}`,
        el('button', { class: 'pbtn small', disabled: page === d.pages.length - 1, onclick: () => { page++; draw(); } }, 'Дальше')));
    }
    wrap.append(tools);
    const kindCls = { handwritten: 'hand', handwritten2: 'hand', pencil: 'pencil', print: 'print', print_old: 'print', signs: 'signs', calendar: 'print' }[d.kind] || '';
    const doc = el('div', { class: 'doc ' + kindCls, lang: 'ru' });
    if (d.kind === 'calendar') { doc.classList.remove('print'); doc.append(el('div', { class: 'mast' }, T(d.title))); doc.append(calendar(d.calendar, old)); }
    else {
      if (d.masthead) doc.append(el('div', { class: 'mast' }, T(d.masthead)));
      if (d.dateline) doc.append(el('div', { class: 'date' }, T(d.dateline)));
      doc.append(T(d.pages[page]));
    }
    wrap.append(doc);
    const row = el('div', { class: 'row' });
    if (d.kind !== 'calendar') row.append(el('button', { class: 'pbtn small', onclick: () => {
      const sel = String(window.getSelection ? window.getSelection() : '').trim();
      if (!sel) { toast('Выделите фразу в тексте, затем нажмите ещё раз.'); return; }
      g.addNote('«' + sel + '»', docId); toast('Фраза приколота к доске.');
    } }, 'Сохранить выделенную фразу'));
    if (onBack) row.append(el('button', { class: 'pbtn small', onclick: onBack }, 'Отложить'));
    wrap.append(row);
  };
  draw();
  openSheet(wrap, { full: d.kind === 'print' || d.kind === 'calendar' });
}
