// Debrief: decrypted only after the case is closed. Every clue carries a label: from the book, invented in the spirit of the book, history.
import { el, openSheet, closeSheet } from './common.js';

const VERDICT = { solved: 'Слепок опознан. Комната снова на своей полке.', half: 'Книга названа верно, но хозяина комнаты вы не узнали.', unsolved: 'Папка закрыта без подписи.' };

export async function openDebrief(app) {
  const g = app.game, o = g.s.outcome;
  const wrap = el('div', { class: 'debrief' });
  let d;
  try { d = await g.debrief(); } catch (e) { wrap.append(el('p', {}, 'Не удалось открыть разбор: ' + e.message)); return openSheet(wrap, { full: true }); }
  const q = g.quality();
  wrap.append(el('h2', {}, 'Разбор дела'));
  wrap.append(el('p', { class: 'verdict' }, VERDICT[o.kind] || ''));
  const A = d.answer;
  wrap.append(el('h3', {}, 'Что это было'));
  wrap.append(el('p', {}, el('b', {}, A.work), `, ${A.author} (${A.year}). Хозяин комнаты: `, el('b', {}, A.hero), '.'));
  wrap.append(el('p', {}, A.about));
  if (d.point) wrap.append(el('p', { class: 'small' }, d.point));

  const acc = q.accuracy || g.boardAccuracy();
  wrap.append(el('div', { class: 'accuracy', id: 'debrief-accuracy' },
    el('p', { class: 'acc-pct' }, `Точность доски: ${acc.pct}%`),
    el('p', { class: 'small' }, `Верных ответов: ${acc.correct} из ${acc.total}. Ошибочных выборов: ${acc.wrong}. Выбор по каждому вопросу окончательный.`)));
  const arch = (typeof g.constructor.archiveAccuracy === 'function' && g.constructor.archiveAccuracy()) || { overall: acc };
  if (arch.overall && (arch.overall.total || 0) > acc.total) {
    wrap.append(el('p', { class: 'small acc-all' }, `По всему архиву: ${arch.overall.pct}% (${arch.overall.correct} из ${arch.overall.total}).`));
  }
  wrap.append(el('h3', {}, `Оценка: ${q.total} из 100. ${q.rank}`));
  const qt = el('table', { class: 'qtable' });
  [[`Ключевые улики (${q.keyN} из ${q.keyCount})`, q.keyPts], [`Прочие улики (${q.otherN})`, q.otherPts], [`Логика доски (верно ${acc.correct} из ${acc.total}, ${acc.pct}%, ошибок: ${acc.wrong})`, q.profilePts],
   ['Попытка', q.attPts], ['Самостоятельность', q.selfPts]].forEach(([a, b]) => qt.append(el('tr', {}, el('td', {}, a), el('td', {}, String(b)))));
  wrap.append(qt);

  wrap.append(boardLogic(app, d));

  const found = g.s.order.filter(id => d.clues[id]);
  const missedKey = Object.keys(d.clues).filter(id => !g.s.clues[id] && g.clueDefs[id] && g.clueDefs[id].key);
  wrap.append(el('h3', {}, 'Найденные улики'));
  wrap.append(el('p', { class: 'small muted' }, 'Пометки: «Книга» значит, деталь есть в романе; «Вымысел» придуман для игры и не противоречит книге; «История» взято из реальной жизни 1865 года.'));
  wrap.append(clueTable(found.map(id => d.clues[id])));
  if (missedKey.length) { wrap.append(el('h3', {}, 'Ключевые улики, которые вы пропустили')); wrap.append(clueTable(missedKey.map(id => d.clues[id]))); }

  if (d.redHerrings && d.redHerrings.length) {
    wrap.append(el('h3', {}, 'Ложные следы'));
    const ul = el('ul'); d.redHerrings.forEach(r => ul.append(el('li', {}, el('b', {}, r.detail), `. Могло навести на: ${r.works}. Опровергают: ${r.refuted}`))); wrap.append(ul);
  }
  if (d.chains) {
    // optional clue chains: which were followed to the end
    const st = Object.fromEntries(g.chainStatus().map(c => [c.id, c]));
    wrap.append(el('h3', {}, 'Цепочки улик'));
    wrap.append(el('p', { class: 'small muted' }, 'Необязательные цепочки: обрывок, подсказка к нему, старинный механизм, улика покрепче. Дело решается и без них.'));
    const ul = el('ul', { class: 'chains' });
    for (const [id, ch] of Object.entries(d.chains)) {
      const s2 = st[id] || { done: false, n: 0, steps: [] };
      ul.append(el('li', { class: s2.done ? 'done' : 'part' }, el('b', {}, (s2.done ? '✓ ' : '· ') + ch.title), `. ${s2.done ? 'Пройдена.' : `Пройдено шагов: ${s2.n} из ${s2.steps.length}.`} Механизм: ${ch.mechanism}. Открывает: ${ch.unlocks}. `,
        el('span', { class: 'small muted' }, ch.labels),
        el('ol', { class: 'small' }, ...ch.steps.map((t, k) => el('li', { class: s2.steps[k] ? 'got' : 'miss' }, t)))));
    }
    wrap.append(ul);
  }
  if (d.conventions) { wrap.append(el('h3', {}, 'Игровые условности')); const ul = el('ul'); d.conventions.forEach(t => ul.append(el('li', {}, t))); wrap.append(ul); }
  if (d.context) { wrap.append(el('h3', {}, 'Исторический фон')); const ul = el('ul'); d.context.forEach(t => ul.append(el('li', {}, t))); wrap.append(ul); }
  if (d.sources) { wrap.append(el('h3', {}, 'Источники')); const ul = el('ul', { class: 'small' }); d.sources.forEach(([t, u]) => ul.append(el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener' }, t)))); wrap.append(ul); }

  const mins = Math.round(g.s.playMs / 60000);
  wrap.append(el('h3', {}, 'Статистика'));
  wrap.append(el('p', { class: 'small' }, `Время в игре: ${mins} мин. Часы слепка: ${g.timeStr()}. Подписей: ${g.s.attempts.used}. Подсказок: ${g.s.hints.shown.length}. Вопросов на доске решено: ${q.slotsN} из ${q.slotsTotal}.`));
  const row = el('div', { class: 'row' });
  if (d.readLink) row.append(el('a', { class: 'pbtn primary', href: d.readLink, target: '_blank', rel: 'noopener' }, 'Прочитать книгу'));
  row.append(el('button', { type: 'button', class: 'pbtn', onclick: () => { closeSheet(); app.newGame(); } }, 'Сыграть заново'));
  row.append(el('button', { type: 'button', class: 'pbtn small', onclick: () => { closeSheet(); app.toStart(); } }, 'В главное меню'));
  wrap.append(row);
  openSheet(wrap, { full: true });
}

function clueTable(items) {
  const t = el('table', { class: 'dtable' });
  t.append(el('tr', {}, el('th', {}, 'Улика'), el('th', {}, 'Пометка'), el('th', {}, 'На что указывает')));
  for (const c of items) {
    t.append(el('tr', {}, el('td', {}, c.title, el('br'), el('span', { class: 'small muted' }, c.where || '')),
      el('td', { class: 'lab' }, c.label, c.ref ? el('span', { class: 'small muted' }, el('br'), c.ref) : null),
      el('td', {}, c.pointsTo || '', c.note ? el('span', { class: 'small muted' }, el('br'), c.note) : null)));
  }
  return t;
}

/** The chain of questions on the board: what was answered, what the right clue was, and the conclusion. Shown only now. */
function boardLogic(app, d) {
  const g = app.game, ev = g.evaluateBoard();
  const box = el('section', { class: 'logic', id: 'logic' });
  const acc = ev.accuracy || app.game.boardAccuracy();
  box.append(el('h3', {}, 'Логика доски'));
  box.append(el('p', { class: 'small' }, `Точность: ${acc.pct}%. Верно ${acc.correct} из ${acc.total}. Ошибочных выборов: ${acc.wrong}.`));
  const expl = Object.fromEntries((d.board || []).map(x => [x.id, x]));
  const ol = el('ol', { class: 'lchain' });
  for (const q of ev.questions) {
    const x = expl[q.id] || {};
    const status = q.solved ? (q.tries ? 'верно, но не с первого раза' : 'верно с первого раза') : q.missed ? 'ошибочный выбор, вопрос закрыт' : 'не решено';
    ol.append(el('li', { class: 'lq' + (q.solved ? ' solid' : '') + (q.missed ? ' miss' : '') },
      el('h4', {}, q.prompt, ' ', el('span', { class: 'small muted' }, status)),
      el('p', { class: 'small' }, q.solved
        ? ((x.answer || '') + '. ' + (x.conclusion || q.conclusion || ''))
        : q.missed
          ? ('Выбор не сошёлся. ' + (q.conclusion || 'Эта улика о другом.'))
          : 'Вопрос остался без ответа.')));
  }
  box.append(ol);
  return box;
}
