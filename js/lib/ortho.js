// Light stylisation of modern Russian text into pre-1918 orthography for the "original" reader mode.
// Rules: final hard sign, i before vowels, yat in a short list of common roots, -ого -> -аго in adjectives.
// It is a stylisation for atmosphere, not a philologically exact conversion (documented in README).
const CONS = 'бвгджзклмнпрстфхцчшщ';
const YAT_ROOTS = [
  ['лет', 'лѣт'], ['мест', 'мѣст'], ['месяц', 'мѣсяц'], ['дел', 'дѣл'], ['бел', 'бѣл'], ['хлеб', 'хлѣб'],
  ['свет', 'свѣт'], ['цвет', 'цвѣт'], ['смех', 'смѣх'], ['грех', 'грѣх'], ['снег', 'снѣг'], ['мер', 'мѣр'],
  ['реч', 'рѣч'], ['рек', 'рѣк'], ['век', 'вѣк'], ['вест', 'вѣст'], ['человек', 'человѣк'], ['дет', 'дѣт'],
  ['медн', 'мѣдн'], ['мед', 'мѣд'], ['бед', 'бѣд'], ['обед', 'обѣд'], ['сосед', 'сосѣд'], ['след', 'слѣд'],
  ['лес', 'лѣс'], ['сед', 'сѣд'], ['вер', 'вѣр'], ['тел', 'тѣл'], ['цел', 'цѣл'], ['сер', 'сѣр'], ['стен', 'стѣн'],
  ['звезд', 'звѣзд'], ['нем', 'нѣм'], ['пен', 'пѣн'], ['пес', 'пѣс'], ['ветер', 'вѣтер'], ['ветр', 'вѣтр']
];
const YAT_WHOLE = { 'нет': 'нѣт', 'где': 'гдѣ', 'две': 'двѣ', 'тех': 'тѣх', 'тем': 'тѣм', 'теми': 'тѣми', 'всех': 'всѣх', 'всем': 'всѣм', 'всеми': 'всѣми', 'здесь': 'здѣсь', 'после': 'послѣ', 'вместе': 'вмѣстѣ', 'около': 'около', 'утра': 'утра', 'тебе': 'тебѣ', 'себе': 'себѣ', 'мне': 'мнѣ' };
const YAT_BLOCK = /^(вер[хнтб]|верёв|мерз|мерт|лест|лет[ая]ть|делик|телег|целов|серд|серьг|серебр|сер[ьа]|медл|немн|немог|немал|немец|пенс|песок|песк|песн|реки|рекр|дел[еьи]ц|векс|тело[сг]|стен[уо]гр|мест[ео]в)/;
const PREFIXES = ['', 'по', 'на', 'за', 'с', 'из', 'раз', 'рас', 'у', 'о', 'об', 'от', 'пере', 'при', 'про', 'вы', 'до', 'не', 'в'];
const ADJ_OGO_EXC = new Set(['много', 'немного', 'строго', 'долго', 'никого', 'ничего', 'многого', 'того', 'кого', 'всего', 'сего', 'него', 'ничего', 'отого']);

function yat(lw) {
  if (YAT_WHOLE[lw]) return YAT_WHOLE[lw];
  for (const p of PREFIXES) {
    if (!lw.startsWith(p)) continue;
    const rest = lw.slice(p.length);
    if (YAT_BLOCK.test(rest)) continue;
    for (const [r, y] of YAT_ROOTS) {
      if (rest.startsWith(r) && rest.length - r.length <= 5) return p + y + rest.slice(r.length);
    }
  }
  return lw;
}

function convertWord(w) {
  if (!/[а-яё]/i.test(w)) return w;
  const upper = w[0] !== w[0].toLowerCase();
  const allUpper = w.length > 1 && w === w.toUpperCase();
  let lw = w.toLowerCase();
  lw = yat(lw);
  if (lw.length > 5 && lw.endsWith('ого') && !ADJ_OGO_EXC.has(lw)) lw = lw.slice(0, -3) + 'аго';
  lw = lw.replace(/и(?=[аеёиоуыэюяй])/g, 'і');
  if (CONS.includes(lw[lw.length - 1])) lw += 'ъ';
  if (allUpper) return lw.toUpperCase();
  if (upper) return lw[0].toUpperCase() + lw.slice(1);
  return lw;
}

export function toOld(text) {
  return String(text).replace(/[А-Яа-яЁё]+/g, convertWord);
}
