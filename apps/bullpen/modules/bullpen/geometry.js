// Bullpen zone geometry.
//
// Stored data (database + device) uses ZONE coordinates:
//   x 0 = left edge of the strike zone, 1 = right edge (catcher's view, so 0 side = 3B side)
//   y 0 = bottom of the zone, 1 = top; allowed range -1..2.
// A zone target is stored as an AREA {x_min,x_max,y_min,y_max} in the same coordinates,
// never as box numbers, so the display grid can change without touching data.
// Open-ended areas use the limits -1 / 2 (e.g. "bury it" = y -1..0).
//
// Drawing works in INCHES (x from plate center, + = 1B side; y = height off the ground),
// on a 17" x 24" zone from 18" to 42". Convert only at the data boundary.

export const ZW = 17, ZH = 24, ZB = 18, ZT = 42, ZX = ZW / 2;
export const BALL_R = 1.45;               // inches; a ball touching the zone is a strike
export const SPOT_HIT_IN = 6;             // spot target "on spot" radius

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r4 = v => Math.round(v * 10000) / 10000;
const r1 = v => Math.round(v * 10) / 10;

export const nToInX = x => x * ZW - ZX;
export const nToInY = y => y * ZH + ZB;
export const inToNX = x => r4(clamp((x + ZX) / ZW, -1, 2));
export const inToNY = y => r4(clamp((y - ZB) / ZH, -1, 2));

// 5x5 target grid edges in inches (outer ring runs to the limits)
export const XE = [-99, -ZX, -ZX / 3, ZX / 3, ZX, 99];
export const YE = [-99, ZB, ZB + 8, ZB + 16, ZT, 99];
const idx = (E, v) => { for (let i = 0; i < 5; i++) if (v < E[i + 1]) return i; return 4; };
export const cellOf = p => ({ c: idx(XE, p.x), r: idx(YE, p.y) });

// a zone target in inches from two grid cells
export function areaFromCells(a, b) {
  const t = {
    x1: XE[Math.min(a.c, b.c)], x2: XE[Math.max(a.c, b.c) + 1],
    y1: YE[Math.min(a.r, b.r)], y2: YE[Math.max(a.r, b.r) + 1],
  };
  // store-equivalent limits so a reused target compares equal after a round trip
  return { x1: nToInX(inToNX(t.x1)), x2: nToInX(inToNX(t.x2)), y1: nToInY(inToNY(t.y1)), y2: nToInY(inToNY(t.y2)) };
}

export const isZone = t => !!t && t.x1 !== undefined;
export const inZone = a => Math.abs(a.x) <= ZX + BALL_R && a.y >= ZB - BALL_R && a.y <= ZT + BALL_R;

// same math as the database view bullpen_pitch_detail
export function missOf(t, a) {
  let dx, dy;
  if (isZone(t)) {
    dx = a.x < t.x1 ? a.x - t.x1 : a.x > t.x2 ? a.x - t.x2 : 0;
    dy = a.y < t.y1 ? a.y - t.y1 : a.y > t.y2 ? a.y - t.y2 : 0;
  } else { dx = a.x - t.x; dy = a.y - t.y; }
  const d = r1(Math.hypot(dx, dy));
  return { dx, dy, d, hit: isZone(t) ? d === 0 : d <= SPOT_HIT_IN };
}

// ---- data boundary: database row <-> drawing (inches) ----
export function rowToPitch(r) {
  let t = null;
  if (r.intended_x_min != null) t = { x1: nToInX(+r.intended_x_min), x2: nToInX(+r.intended_x_max), y1: nToInY(+r.intended_y_min), y2: nToInY(+r.intended_y_max) };
  else if (r.intended_x != null) t = { x: nToInX(+r.intended_x), y: nToInY(+r.intended_y) };
  return {
    id: r.id, seq: r.seq, type: r.pitch_type, t,
    a: { x: nToInX(+r.actual_x), y: nToInY(+r.actual_y) },
    velo: r.velo == null ? null : +r.velo,
    res: r.result === 'Strike' ? 'S' : r.result === 'Ball' ? 'B' : null,
    over: !!r.result_overridden,
  };
}

export function pitchToRow(p, sessionId) {
  const z = isZone(p.t), s = p.t && !z;
  return {
    id: p.id, session_id: sessionId, seq: p.seq, pitch_type: p.type,
    intended_x: s ? inToNX(p.t.x) : null, intended_y: s ? inToNY(p.t.y) : null,
    intended_x_min: z ? inToNX(p.t.x1) : null, intended_x_max: z ? inToNX(p.t.x2) : null,
    intended_y_min: z ? inToNY(p.t.y1) : null, intended_y_max: z ? inToNY(p.t.y2) : null,
    actual_x: inToNX(p.a.x), actual_y: inToNY(p.a.y),
    velo: p.velo == null ? null : p.velo,
    result: p.res === 'S' ? 'Strike' : p.res === 'B' ? 'Ball' : null,
    result_overridden: !!p.over,
  };
}

export function stats(ps) {
  const n = ps.length, s = ps.filter(p => p.res === 'S').length, v = ps.filter(p => p.velo).map(p => p.velo);
  const mm = ps.filter(p => p.t).map(p => missOf(p.t, p.a)), m = mm.map(o => o.d);
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  return {
    n, s, sp: n ? Math.round(s / n * 100) : 0,
    av: v.length ? avg(v).toFixed(1) : '', top: v.length ? Math.max(...v).toFixed(1).replace(/\.0$/, '') : '',
    miss: m.length ? avg(m).toFixed(1) : '',
    on: mm.length ? Math.round(mm.filter(o => o.hit).length / mm.length * 100) + '%' : '',
  };
}
