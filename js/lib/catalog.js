// Answer catalog: lookup of works and heroes from free text (GDD 8.2, 9.4).
import { phraseScore } from './text.js';

export function findWorks(catalog, input, opt) {
  const res = [];
  for (const w of catalog.works) {
    let best = 0;
    for (const t of w.titles) best = Math.max(best, phraseScore(input, t, opt));
    if (best > 0) res.push({ work: w, score: best });
  }
  res.sort((a, b) => b.score - a.score);
  return res;
}

export function findHeroes(catalog, input, opt, work = null) {
  const res = [];
  for (const w of (work ? [work] : catalog.works)) {
    for (const h of w.heroes) {
      let best = 0;
      for (const a of h.aliases) best = Math.max(best, phraseScore(input, a, opt));
      if (best > 0) res.push({ work: w, hero: h, score: best });
    }
  }
  res.sort((a, b) => b.score - a.score);
  return res;
}

/**
 * Resolve a (work, hero) pair typed by the player.
 * status: ok | unknown_work | ambiguous_work | unknown_hero | hero_not_in_work
 */
export function resolveAnswer(catalog, workText, heroText, opt) {
  const works = findWorks(catalog, workText, opt);
  if (!works.length) return { status: 'unknown_work' };
  const top = works.filter(x => x.score === works[0].score);
  let work = null;
  if (top.length === 1) work = top[0].work;
  else {
    // Ambiguous title: let the hero decide between equally good works.
    const withHero = top.filter(x => findHeroes(catalog, heroText, opt, x.work).length);
    if (withHero.length === 1) work = withHero[0].work;
    else return { status: 'ambiguous_work', options: top.map(x => x.work.titles[0]) };
  }
  const heroes = findHeroes(catalog, heroText, opt, work);
  if (!heroes.length) {
    const elsewhere = findHeroes(catalog, heroText, opt);
    return { status: elsewhere.length ? 'hero_not_in_work' : 'unknown_hero', work };
  }
  return { status: 'ok', work, hero: heroes[0].hero, heroAlias: pickAlias(heroes[0].hero, heroText, opt) };
}

function pickAlias(hero, input, opt) {
  let best = hero.aliases[0], s = -1;
  for (const a of hero.aliases) { const v = phraseScore(input, a, opt); if (v > s) { s = v; best = a; } }
  return hero.aliases[0] === best ? best : best;
}
