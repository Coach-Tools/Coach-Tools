// Spreadsheet (CSV) export of pens: one row per pitch, in plain coach words and inches.
// Pure functions (no DOM) so they can be tested in node.
import { rowToPitch, missOf, isZone } from './geometry.js';

const r1 = v => Math.round(v * 10) / 10;
const q = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const pname = p => [p.first_name, p.last_name].filter(Boolean).join(' ');

export const CSV_HEAD = ['Date', 'Pitcher', '#', 'Throws', 'Pen type', 'Pitch', 'Type', 'Velo', 'Strike/Ball',
  'Target', 'On target', 'Miss (in)', 'Miss side (in, + toward 1B side)', 'Miss height (in, + high)',
  'Location across plate (in, + toward 1B side)', 'Location height (in)', 'Pen notes'];

// how the target reads in a sheet (inches; across = from the middle of the plate, catcher's view)
export function targetText(t) {
  if (!t) return '';
  if (isZone(t)) {
    const x1 = Math.max(t.x1, -24), x2 = Math.min(t.x2, 24), y1 = Math.max(t.y1, 0), y2 = Math.min(t.y2, 60);
    return `Zone ${r1(x1)} to ${r1(x2)} across, ${r1(y1)} to ${r1(y2)} high`;
  }
  return `Spot ${r1(t.x)} across, ${r1(t.y)} high`;
}

/**
 * pens: session rows with _pitches; playerOf(id) -> player row.
 * Pens oldest first, pitches in order; the pen's notes ride on its first pitch's row.
 */
export function pensToCSV(pens, playerOf) {
  const lines = [CSV_HEAD.map(q).join(',')];
  const sorted = pens.slice().sort((a, b) => (a.session_date + (a.created_at || '')).localeCompare(b.session_date + (b.created_at || '')));
  for (const s of sorted) {
    const pl = playerOf(s.player_id) || {};
    const rows = (s._pitches || []).slice().sort((a, b) => a.seq - b.seq);
    rows.forEach((r, i) => {
      const p = rowToPitch(r), m = p.t ? missOf(p.t, p.a) : null;
      lines.push([
        s.session_date, pname(pl), pl.jersey ?? '', pl.throws ?? '', s.pen_type || 'Bullpen', p.seq, p.type,
        p.velo ?? '', p.res === 'S' ? 'Strike' : p.res === 'B' ? 'Ball' : '',
        targetText(p.t), m ? (m.hit ? 'Yes' : 'No') : '', m ? m.d : '', m ? r1(m.dx) : '', m ? r1(m.dy) : '',
        r1(p.a.x), r1(p.a.y), i === 0 ? (s.notes || '') : '',
      ].map(q).join(','));
    });
  }
  return '﻿' + lines.join('\r\n') + '\r\n';   // BOM so Excel reads names with accents correctly
}

// a tidy file name: "bullpen-jake-miller-2026-12-01-to-2026-12-04.csv"
export function csvName(parts) {
  return 'bullpen-' + parts.filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') + '.csv';
}
