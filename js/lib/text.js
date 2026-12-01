// Text normalisation and fuzzy matching (GDD 8.2). Shared by the game and the Node tools.
const LAT2CYR = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
const STOP = new Set(['и', 'а', 'the', 'a', 'an', 'of', 'and', 'de', 'la', 'le', 'du', 'des', 'в', 'из', 'на']);

export function normalize(s) {
  if (!s) return '';
  let t = String(s).toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[ѣ]/g, 'е').replace(/[і]/g, 'и').replace(/[ѳ]/g, 'ф').replace(/ъ(?=\s|$)/g, '')
    .replace(/[«»"„“”'’`´]/g, '')
    .replace(/[^0-9a-zа-я\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ').trim();
  // Mixed-script words: map Latin look-alikes to Cyrillic (e.g. "Рaскольников" typed with a Latin "a").
  t = t.split(' ').map(w => (/[а-я]/.test(w) && /[a-z]/.test(w)) ? w.replace(/[a-z]/g, ch => LAT2CYR[ch] || ch) : w).join(' ');
  return t;
}

export function words(s) {
  return normalize(s).split(' ').filter(w => w && !STOP.has(w));
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

export function wordClose(a, b, opt = {}) {
  const shortLen = opt.shortLen ?? 6, dShort = opt.maxDistShort ?? 1, dLong = opt.maxDistLong ?? 2;
  const len = Math.max(a.length, b.length);
  if (len <= 2) return a === b;
  const max = len <= shortLen ? dShort : dLong;
  return levenshtein(a, b) <= max;
}

/** Compare free input with an alias, word-order free. Returns 0..1 (1 = every word of both matched). */
export function phraseScore(input, alias, opt) {
  const iw = words(input), aw = words(alias);
  if (!iw.length || !aw.length) return 0;
  const used = new Set();
  let hit = 0;
  for (const w of aw) {
    const k = iw.findIndex((x, i) => !used.has(i) && wordClose(x, w, opt));
    if (k >= 0) { used.add(k); hit++; }
  }
  const extra = iw.length - used.size;
  if (hit === aw.length && extra === 0) return 1;           // exact (fuzzy) match
  if (hit === aw.length) return 0.8;                         // alias fully inside the input
  if (extra === 0 && hit >= Math.ceil(aw.length / 2)) return 0.6; // input is a part of a longer alias
  return 0;
}
