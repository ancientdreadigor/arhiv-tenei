// Shared condition language (GDD 9.5): all, any, not, flag, clue, obs, time, visited, node, location,
// slotConfirmed, attemptsUsed, stuck, objState, phase, day (1.3).
export function evalCond(c, ctx) {
  if (c == null) return true;
  if (Array.isArray(c)) return c.every(x => evalCond(x, ctx));
  if (c.all) return c.all.every(x => evalCond(x, ctx));
  if (c.any) return c.any.some(x => evalCond(x, ctx));
  if (c.not) return !evalCond(c.not, ctx);
  if (c.flag) return !!ctx.flags[c.flag];
  if (c.clue) return !!ctx.clues[c.clue];
  if (c.obs) return !!ctx.clues[c.obs];
  if (c.visited) return !!ctx.visited[c.visited];
  if (c.node) return ctx.node === c.node || (Array.isArray(c.node) && c.node.includes(ctx.node));
  if (c.location) return ctx.location === c.location || (Array.isArray(c.location) && c.location.includes(ctx.location));
  if (c.slotConfirmed) return !!(ctx.slots[c.slotConfirmed] && ctx.slots[c.slotConfirmed].locked);
  if (c.attemptsUsed != null) return (ctx.attemptsUsed || 0) >= c.attemptsUsed;
  if (c.stuck != null) return (ctx.stuck || 0) >= c.stuck;
  if (c.objState) return (ctx.objStates[c.objState.id] || null) === c.objState.state;
  if (c.time) {
    const t = ctx.time, h = c.time;
    if (h.hourGte != null && t < h.hourGte * 60) return false;
    if (h.hourLt != null && t >= h.hourLt * 60) return false;
    if (h.minGte != null && t < h.minGte) return false;
    if (h.minLt != null && t >= h.minLt) return false;
    return true;
  }
  // 1.3: time of day. phase: 'night' or ['evening','night']; day: { gte: 1 } counts sleeps
  if (c.phase) return Array.isArray(c.phase) ? c.phase.includes(ctx.phase) : ctx.phase === c.phase;
  if (c.day) return (c.day.gte == null || (ctx.day || 0) >= c.day.gte) && (c.day.lt == null || (ctx.day || 0) < c.day.lt);
  if (c.cluesCount != null) return Object.keys(ctx.clues).length >= c.cluesCount;
  throw new Error('Unknown condition: ' + JSON.stringify(c));
}
