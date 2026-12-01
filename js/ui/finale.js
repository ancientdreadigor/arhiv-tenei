// "Sign the folder": gate, fuzzy answer with confirmation, attempts, easy mode, give up.
import { el, openSheet, closeSheet, toast } from './common.js';
import { workHash } from '../lib/crypto.js';
import { openDebrief } from './debrief.js';

const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };

export function openFinale(app) {
  const g = app.game;
  if (g.s.outcome) return openDebrief(app);
  const can = g.canAnswer();
  const wrap = el('div', { class: 'finale' });
  wrap.append(el('h2', {}, 'Подписать папку'));
  if (!can.ok) {
    if (can.reason === 'gate') {
      wrap.append(el('p', {}, 'Подписывать рано. Слепок ещё не узнан как следует.'));
      wrap.append(el('p', { class: 'small' }, `Улик: ${can.n} из ${can.need} необходимых.` + (can.missing.length ? ` Не хватает сведений: ${can.missing.join(', ')}.` : '')));
    } else if (can.reason === 'retry') {
      wrap.append(el('p', {}, 'После неверной подписи нужно что-то новое: ещё ' + (can.needClues - can.newClues) + ' ' + plural(can.needClues - can.newClues, 'улика', 'улики', 'улик') + ' или новые нити на доске.'));
    }
    wrap.append(el('div', { class: 'row' }, el('button', { type: 'button', class: 'pbtn', onclick: closeSheet }, 'Вернуться к поискам'), giveUpBtn(app)));
    return openSheet(wrap);
  }
  const A = g.s.attempts;
  wrap.append(el('p', {}, 'Назовите книгу, из которой этот слепок, и того, кто живёт в этой комнате.'));
  wrap.append(el('p', { class: 'small muted' }, `Осталось попыток: ${can.left}. Можно писать как помнится: опечатки и порядок слов не важны.`));
  if (A.history.length) wrap.append(el('p', { class: 'small' }, 'Прежние подписи: ' + A.history.map(h => h.workOk ? 'книга верна, хозяин нет' : 'не подошла').join('; ') + '.'));

  const form = el('div');
  wrap.append(form);
  const drawForm = () => {
    form.innerHTML = '';
    if (A.easy) return drawEasy(app, form);
    const w = el('input', { type: 'text', id: 'f-work', placeholder: 'Произведение', autocomplete: 'off', 'aria-label': 'Произведение' });
    const h = el('input', { type: 'text', id: 'f-hero', placeholder: 'Хозяин комнаты', autocomplete: 'off', 'aria-label': 'Хозяин комнаты' });
    const msg = el('p', { class: 'verdict' });
    const go = el('button', { type: 'button', class: 'pbtn primary', id: 'f-go', onclick: () => {
      const r = g.resolve(w.value, h.value);
      msg.innerHTML = '';
      if (r.status === 'unknown_work') return msg.append('Такой книги в архиве не нашлось. Проверьте название.');
      if (r.status === 'ambiguous_work') return msg.append('Под это подходит несколько книг: ' + r.options.map(x => '«' + x + '»').join(', ') + '. Уточните.');
      if (r.status === 'unknown_hero') return msg.append(`Книгу «${r.work.titles[0]}» архив знает, а такого героя нет. Проверьте имя.`);
      if (r.status === 'hero_not_in_work') return msg.append(`Такой герой есть в архиве, но не в «${r.work.titles[0]}».`);
      confirmBox(app, msg, r.work, r.hero, r.heroAlias);
    } }, 'Подписать');
    form.append(w, h, go, msg);
    if (!A.used) form.append(el('p', { class: 'small' }, el('button', { type: 'button', class: 'pbtn small', onclick: () => { A.easy = true; g.save(); drawForm(); } }, 'Облегчённый режим: выбор из списка, 2 попытки')));
  };
  drawForm();
  wrap.append(el('div', { class: 'row' }, el('button', { type: 'button', class: 'pbtn small', onclick: closeSheet }, 'Ещё поискать'), giveUpBtn(app)));
  openSheet(wrap);
}

function confirmBox(app, msg, work, hero, alias) {
  const yes = el('button', { class: 'pbtn primary', type: 'button', id: 'f-yes' }, 'Да, подписать');
  // click covers mouse, touch and keyboard; the guard stops a double tap from signing twice
  yes.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); doSubmit(app, work.id, hero.id, yes); });
  msg.append(`Вы имеете в виду «${work.titles[0]}», хозяин комнаты ${alias || hero.aliases[0]}?`, el('br'), yes, ' ',
    el('button', { class: 'pbtn small', type: 'button', onclick: () => { msg.innerHTML = ''; } }, 'Исправить'));
}

let busy = false;
async function doSubmit(app, workId, heroId, btn) {
  if (busy) return;
  busy = true;
  const g = app.game;
  if (btn) { btn.disabled = true; btn.textContent = 'Подписываю...'; }
  try {
    const r = await g.submit(workId, heroId);
    if (r.error) { toast(r.error.reason === 'retry' ? 'Сначала найдите что-то новое.' : 'Подписывать пока рано.', 3000, { kind: 'warn' }); return openFinale(app); }
    if (r.ok) { app.audio.sfx('sfx.bell'); return await openDebrief(app); }
    if (r.closed) return await openDebrief(app);
    const last = g.s.attempts.history.at(-1);
    app.audio.sfx('sfx.nope');
    toast(g.p.finale.wrongFeedback + (last.workOk ? ' Книга, кажется, верна.' : ''), 4000, { kind: 'warn' });
    openFinale(app);
  } catch (e) {
    console.error(e);
    toast('Не получилось подписать: ' + (e && e.message ? e.message : e) + '. Попробуйте ещё раз.', 6000, { kind: 'warn' });
    if (btn) { btn.disabled = false; btn.textContent = 'Да, подписать'; }
  } finally { busy = false; }
}

async function easyWorks(app) {
  const g = app.game, F = g.p.finale, salt = g.c.answerSalt;
  let right = null;
  for (const w of g.catalog.works) if ('sha256:' + await workHash(salt, w.id) === g.c.workHash) { right = w; break; }
  const ids = new Set([right && right.id, ...F.easyMode.redHerringWorks].filter(Boolean));
  // deterministic filler so the list is the same on every visit
  const rest = g.catalog.works.filter(w => !ids.has(w.id)).sort((a, b) => (a.id.charCodeAt(4) * 7 + a.id.charCodeAt(3)) % 13 - (b.id.charCodeAt(4) * 7 + b.id.charCodeAt(3)) % 13);
  for (const w of rest) { if (ids.size >= F.easyMode.listSize) break; ids.add(w.id); }
  return g.catalog.works.filter(w => ids.has(w.id)).sort((a, b) => a.titles[0].localeCompare(b.titles[0], 'ru'));
}

async function drawEasy(app, form) {
  const g = app.game;
  const list = await easyWorks(app);
  const ws = el('select', { 'aria-label': 'Произведение' }, el('option', { value: '' }, 'Выберите книгу'), ...list.map(w => el('option', { value: w.id }, `«${w.titles[0]}», ${w.author}`)));
  const hs = el('select', { 'aria-label': 'Хозяин комнаты', disabled: true }, el('option', { value: '' }, 'Сначала книгу'));
  ws.addEventListener('change', () => {
    const w = list.find(x => x.id === ws.value);
    hs.innerHTML = ''; hs.disabled = !w;
    hs.append(el('option', { value: '' }, w ? 'Выберите героя' : 'Сначала книгу'), ...(w ? w.heroes.map(h => el('option', { value: h.id }, h.aliases[0])) : []));
  });
  const msg = el('p', { class: 'verdict' });
  form.append(el('label', {}, 'Книга', ws), el('label', {}, 'Хозяин', hs), el('button', { type: 'button', class: 'pbtn primary', onclick: () => {
    if (!ws.value || !hs.value) { msg.textContent = 'Выберите и книгу, и героя.'; return; }
    const w = list.find(x => x.id === ws.value), h = w.heroes.find(x => x.id === hs.value);
    msg.innerHTML = ''; confirmBox(app, msg, w, h, h.aliases[0]);
  } }, 'Подписать'), msg);
}

function giveUpBtn(app) {
  return el('button', { type: 'button', class: 'pbtn small', onclick: e => {
    const b = e.currentTarget;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Точно закрыть без подписи?'; return; }
    app.game.giveUp(); openDebrief(app);
  } }, 'Закрыть папку без подписи');
}
