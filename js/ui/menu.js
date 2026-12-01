// Game menu, settings, how-to-play.
import { el, openSheet, closeSheet, toast } from './common.js';
import { openFinale } from './finale.js';

export function howtoContent() {
  return el('div', { class: 'howto' },
    el('h2', {}, 'Как играть'),
    el('p', {}, 'Вы в слепке места из классической книги. Хозяина нет. Узнайте по вещам и голосам, что это за книга и чей это мир.'),
    el('ul', {},
      el('li', {}, 'Проведите пальцем или мышью, чтобы осмотреться. Двумя пальцами или колесом можно приблизить.'),
      el('li', {}, 'Нажмите на то, что привлекло внимание. Метки не подсвечиваются: смотрите сами.'),
      el('li', {}, 'Вблизи на вещи нет кнопок: нажмите на саму картинку, чтобы взаимодействовать с ней. Что видно, то и берётся. Кнопки «Осмотреть» и «Взаимодействовать» наверху выбирают, что сделает следующее нажатие. Задержите палец на картинке: лупа. Игра не подсказывает, что и где сработает: пробуйте.'),
      el('li', {}, 'Круглые стрелки в кадре подводят ближе к вещам и ведут в соседние места. Стрелка внизу или сбоку возвращает назад.'),
      el('li', {}, 'Полезные мелочи попадают в сумку (во второй истории в торбу). Нажмите вещь, чтобы взять её в руку, и нажмите ею на место в кадре или на картинку вблизи. Отслужившая вещь сама уходит из сумки. Ещё раз на ту же вещь, на пустое место или Esc: положить. Одну вещь можно перетащить на другую.'),
      el('li', {}, 'Вещь, которую можно повернуть, поворачивается сама: зажмите её пальцем или мышью и ведите. Иногда главное написано на обороте.'),
      el('li', {}, 'Задержите палец на месте на полторы секунды, чтобы прислушаться. Нажмите на строку с услышанным голосом, и она уйдёт на доску.'),
      el('li', {}, 'На «Доске» улики приколоты картинками. Протяните красные нити от улик к вопросам и между уликами. Игра не подсказывает, верна ли нить: всё разберут в конце.'),
      el('li', {}, 'Когда соберёте достаточно, нажмите «Подписать папку» и назовите книгу и героя. Попыток три.'),
      el('li', {}, 'В «Журнале» записано всё: нажатые кнопки, услышанные голоса и ваши действия.'),
      el('li', {}, 'Если застряли, нажмите «Подумать»: мысль подскажет, куда смотреть и что искать, но не назовёт ответ на доске.'),
      el('li', {}, 'На доске выбор улики окончательный: три варианта нельзя перебрать. Неверный выбор закрывает вопрос и снижает точность в конце уровня и по архиву.'),
      el('li', {}, 'Время суток идёт само: утро, день, вечер, ночь. Часы в углу показывают, что сейчас. Одни улики видны только днём, другие только ночью, а некоторые места открыты лишь в свои часы. Назад время не идёт: чтобы снова настало утро, поспите в своём для уровня месте (кровать, печь, нары).'),
      el('li', {}, 'Если вещь или место уже осмотрены до конца, вы услышите об этом короткой фразой, а на картине появится едва заметная отметка.'),
      el('li', {}, 'В кармане короткое касание выбирает вещь, второе касание другой вещи складывает их, как перетаскивание. Долгое касание или кнопка «Смотреть» открывает осмотр. Перетаскивание тоже действует.'),));
}

export function settingsContent(app) {
  const S = app.settings;
  const opt = (key, label, hint, after) => el('label', {}, el('input', { type: 'checkbox', checked: !!S[key], onchange: e => { S[key] = e.target.checked; app.saveSettings(); after && after(); } }), ' ', label, hint ? el('span', { class: 'small muted' }, el('br'), hint) : null);
  return el('div', { class: 'settings' },
    el('h2', {}, 'Настройки'),
    opt('sound', 'Звук', 'Записи из свободных фонотек, недостающее синтезировано.', () => app.audio.setEnabled(S.sound)),
    el('label', { class: 'slider' }, 'Музыка ', el('input', { type: 'range', id: 'set-music', min: '0', max: '100', step: '5', value: String(Math.round((S.musicVol ?? 0.25) * 100)), 'aria-label': 'Громкость музыки',
      oninput: e => { S.musicVol = +e.target.value / 100; app.audio.setMusicVol(S.musicVol); app.saveSettings(); } }),
      el('span', { class: 'small muted' }, el('br'), 'Тихая музыка без слов, своя для каждого места. Ноль выключает.')),
    opt('voices', 'Голоса', 'Озвучка голосов за окнами и дверями (синтез речи). Субтитры остаются всегда.', () => { app.audio.voices = S.voices !== false; if (!app.audio.voices) app.audio.stopVoice(); }),
    opt('strict', 'Строгий режим', 'Без автоматических подсказок. Кнопка «Подумать» тоже молчит.', () => { app.game && (app.game.settings = S); }),
    opt('clean', 'Чистый кадр', 'Курсор не меняется над интересными местами (на компьютере).', () => app.applySettings()),
    opt('reduceMotion', 'Меньше движения', 'Без снега, пыли и мерцания. Системная настройка «уменьшить движение» учитывается сама.', () => app.applySettings()),
    opt('fillPhone', 'Крупная картинка на телефоне', 'Комната во весь экран, листается пальцем. По умолчанию видна вся комната.', () => { app.applySettings(); if (app.scene) { app.scene.zoom = 1; app.scene.fit(false); } }),
    opt('oldSpelling', 'Старая орфография в документах', 'Стилизация, сделанная автоматически.'),
    opt('largeText', 'Крупный текст', null, () => app.applySettings()));
}

export function openMenu(app) {
  const g = app.game;
  const wrap = el('div', { class: 'menu' });
  wrap.append(el('h2', {}, 'Меню'));
  const b = (label, fn, cls = 'pbtn') => el('button', { type: 'button', class: cls, onclick: fn }, label);
  wrap.append(el('div', { class: 'actions' },
    b('Подождать полчаса', () => {
      // 1.3: the night does not end by itself: at its end the clock stands until the player sleeps
      if (g.c.dayCycle && g.s.time >= g.DC.nightCap) { closeSheet(); const sp = g.sleepSpot(); toast('Ночь сама не кончится. Чтобы настало утро, надо поспать' + (sp ? ': ' + g.placeName(sp.node) + '.' : '.'), 3200, { kind: 'world' }); return; }
      g.wait(); closeSheet(); toast('Время идёт... ' + g.phaseLabel() + ', ' + g.timeStr());
    }),
    b('Подписать папку', () => openFinale(app)),
    b('Настройки', () => openSheet(el('div', {}, settingsContent(app), el('button', { type: 'button', class: 'pbtn small', onclick: () => openMenu(app) }, 'Назад')))),
    b('Как играть', () => openSheet(el('div', {}, howtoContent(), el('button', { type: 'button', class: 'pbtn small', onclick: () => openMenu(app) }, 'Назад')))),
    b('Сохранить в файл', () => {
      const blob = new Blob([JSON.stringify(g.s)], { type: 'application/json' });
      const a = el('a', { href: URL.createObjectURL(blob), download: `${g.c.id}-save.json` }); document.body.append(a); a.click(); a.remove();
    }),
    b('Загрузить из файла', () => {
      const inp = el('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
      inp.addEventListener('change', async () => {
        try { const s = JSON.parse(await inp.files[0].text()); if (s.caseId !== g.c.id) throw new Error('другое дело'); app.loadState(s); closeSheet(); toast('Загружено.'); }
        catch (e) { toast('Не удалось загрузить: ' + e.message); }
      });
      document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
    }),
    b('В главное меню', () => { closeSheet(); app.toStart(); }, 'pbtn small')));
  wrap.append(el('p', { class: 'small muted' }, `Часы слепка: ${g.timeStr()}. Сохранение автоматическое.`));
  openSheet(wrap);
}
