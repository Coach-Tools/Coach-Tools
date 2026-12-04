// Pen report as a real PDF file (Letter, one page per pen), built by hand: no library.
// Why: iPhone/iPad home-screen apps can't open the print dialog, so the app makes the PDF and
// hands it to the share sheet (Print, Save to Files, Messages, AirDrop) or downloads it.
// Pure functions (no DOM) so they can be tested in node.
import { rowToPitch, missOf, stats, isZone, ZX, ZB, ZT, BALL_R } from './geometry.js';

// ---------- a tiny PDF writer: lines, rectangles, circles, text in the built-in Helvetica fonts
const PW = 612, PH = 792;                        // Letter, in points (1/72")
const f2 = n => (Math.round(n * 100) / 100).toString();
const rgb = hex => { const h = String(hex || '#888888').replace('#', ''); const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '8');
  return [0, 2, 4].map(i => f2(parseInt(v.slice(i, i + 2), 16) / 255)).join(' '); };
const ASCII_FIX = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', ' ': ' ', '•': '·' };
const pdfText = s => String(s ?? '').replace(/[‘’“”–—… •]/g, c => ASCII_FIX[c])
  .replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, c => '\\' + c);
// rough Helvetica widths (enough to center a number or wrap a note)
export const textWidth = (s, size, bold) => String(s ?? '').split('').reduce((w, c) =>
  w + (/[0-9]/.test(c) ? 0.556 : /[ il.,'|!:;]/.test(c) ? 0.28 : /[mwMW@%]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.68 : 0.53) * (bold ? 1.06 : 1), 0) * size;

class Pdf {
  constructor() { this.pages = []; this.img = null; }
  page() { this.c = []; this.pages.push(this.c); return this; }
  Y(y) { return PH - y; }                         // draw with y measured from the top
  fill(hex) { this.c.push(rgb(hex) + ' rg'); return this; }
  stroke(hex, w = 1, dash) { this.c.push(rgb(hex) + ' RG', f2(w) + ' w', dash ? `[${dash.join(' ')}] 0 d` : '[] 0 d'); return this; }
  rect(x, y, w, h, mode = 'S') { this.c.push(`${f2(x)} ${f2(this.Y(y + h))} ${f2(w)} ${f2(h)} re ${mode}`); return this; }
  line(x1, y1, x2, y2) { this.c.push(`${f2(x1)} ${f2(this.Y(y1))} m ${f2(x2)} ${f2(this.Y(y2))} l S`); return this; }
  poly(pts, mode = 'B') { this.c.push(pts.map(([x, y], i) => `${f2(x)} ${f2(this.Y(y))} ${i ? 'l' : 'm'}`).join(' ') + ` h ${mode}`); return this; }
  circle(cx, cy, r, mode = 'f') {
    const k = 0.5523 * r, y = this.Y(cy);
    this.c.push(`${f2(cx + r)} ${f2(y)} m ${f2(cx + r)} ${f2(y + k)} ${f2(cx + k)} ${f2(y + r)} ${f2(cx)} ${f2(y + r)} c ` +
      `${f2(cx - k)} ${f2(y + r)} ${f2(cx - r)} ${f2(y + k)} ${f2(cx - r)} ${f2(y)} c ` +
      `${f2(cx - r)} ${f2(y - k)} ${f2(cx - k)} ${f2(y - r)} ${f2(cx)} ${f2(y - r)} c ` +
      `${f2(cx + k)} ${f2(y - r)} ${f2(cx + r)} ${f2(y - k)} ${f2(cx + r)} ${f2(y)} c ${mode}`);
    return this;
  }
  // a JPEG (bytes) placed with its top-left at x,y, w x h points
  image(x, y, w, h) { if (this.img) this.c.push(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(this.Y(y + h))} cm /Im1 Do Q`); return this; }
  text(x, y, s, size = 10, { bold = false, color = '#141a22', align = 'left' } = {}) {
    const w = textWidth(s, size, bold), xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.c.push(`BT /${bold ? 'F2' : 'F1'} ${f2(size)} Tf ${rgb(color)} rg ${f2(xx)} ${f2(this.Y(y))} Td (${pdfText(s)}) Tj ET`);
    return this;
  }
  bytes() {
    const objs = [];   // [id] = body
    const add = body => { objs.push(body); return objs.length; };
    const catalog = add(''), pagesId = add('');
    const fr = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const fb = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    let im = null;
    if (this.img) {
      const j = this.img, raw = Array.from(j.jpeg, c => String.fromCharCode(c)).join('');
      im = add(`<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${raw.length} >>\nstream\n${raw}\nendstream`);
    }
    const kids = this.pages.map(ops => {
      const stream = ops.join('\n');
      const cs = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${fr} 0 R /F2 ${fb} 0 R >>${im ? ` /XObject << /Im1 ${im} 0 R >>` : ''} >> /Contents ${cs} 0 R >>`);
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'; const offs = [];
    objs.forEach((b, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const u = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) u[i] = out.charCodeAt(i) & 255;
    return u;
  }
}

// ---------- the pen report
const INK = '#141a22', MUTE = '#4a5462', LINE = '#c9d1dc', ZONEBG = '#f3f5f8', TGT = '#d7f0dd', TGTLINE = '#6fb784';
const fmtDate = d => { const t = new Date(d + 'T12:00'); return isNaN(t) ? d : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
const nameOf = p => [p.jersey ? '#' + p.jersey : '', p.first_name, p.last_name].filter(Boolean).join(' ');

function wrap(s, size, width) {
  const out = [];
  for (const para of String(s || '').split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) {
      const t = line ? line + ' ' + w : w;
      if (textWidth(t, size) > width && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

function plot(d, s, ps, x0, y0, pw, view) {
  const ph = pw * 60 / 48, mir = view === 'pitcher' ? -1 : 1;
  const X = xin => x0 + (mir * xin + 24) / 48 * pw, Yi = yin => y0 + (60 - yin) / 60 * ph, sc = pw / 48;
  d.fill(ZONEBG).stroke(LINE, 0.8).rect(x0, y0, pw, ph, 'B');
  // shadow ring (one target box out from the zone)
  d.stroke('#8a94a3', 0.7, [3, 2]).rect(Math.min(X(-ZX - 17 / 3), X(ZX + 17 / 3)), Yi(ZT + 8), (ZX * 2 + 34 / 3) * sc, (ZT - ZB + 16) * sc, 'S');
  // targets (each different one once)
  const seen = new Set();
  for (const p of ps) {
    if (!p.t) continue;
    const key = JSON.stringify(p.t); if (seen.has(key)) continue; seen.add(key);
    if (isZone(p.t)) {
      const x1 = Math.max(p.t.x1, -24), x2 = Math.min(p.t.x2, 24), y1 = Math.max(p.t.y1, 0), y2 = Math.min(p.t.y2, 60);
      d.fill(TGT).stroke(TGTLINE, 0.6).rect(Math.min(X(x1), X(x2)), Yi(y2), Math.abs(X(x2) - X(x1)), (y2 - y1) * sc, 'B');
    } else d.stroke(TGTLINE, 1).circle(X(p.t.x), Yi(p.t.y), 6 * sc, 'S');
  }
  // zone + grid
  d.stroke(INK, 1.4).rect(X(-ZX * mir), Yi(ZT), ZX * 2 * sc, (ZT - ZB) * sc, 'S');
  d.stroke('#7d8796', 0.5);
  for (const f of [1 / 3, 2 / 3]) { const xx = -ZX + f * ZX * 2; d.line(X(xx), Yi(ZT), X(xx), Yi(ZB)); const yy = ZB + f * (ZT - ZB); d.line(X(-ZX), Yi(yy), X(ZX), Yi(yy)); }
  // home plate at the bottom
  const pl = X(-ZX), pr = X(ZX), cx = (pl + pr) / 2, b = y0 + ph;
  d.fill('#ffffff').stroke('#7d8796', 0.8).poly(view === 'pitcher' ? [[pl, b - 4], [pr, b - 4], [pr, b - 11], [cx, b - 18], [pl, b - 11]] : [[pl, b - 18], [pr, b - 18], [pr, b - 11], [cx, b - 4], [pl, b - 11]]);
  d.text(x0 + 5, y0 + 11, view === 'pitcher' ? "Pitcher's view" : "Catcher's view", 7.5, { bold: true, color: MUTE });
  d.text(x0 + 5, b - 5, view === 'pitcher' ? '1B side' : '3B side', 7, { color: MUTE }).text(x0 + pw - 5, b - 5, view === 'pitcher' ? '3B side' : '1B side', 7, { color: MUTE, align: 'right' });
  // pitches, numbered
  const r = Math.max(BALL_R * sc, 6.2);
  for (const p of ps) {
    const px = X(Math.max(-24, Math.min(24, p.a.x))), py = Yi(Math.max(0, Math.min(60, p.a.y)));
    d.fill(d.col[p.type] || '#888888').circle(px, py, r, 'f');
    d.text(px, py + 2.4, p.seq, 6.6, { bold: true, color: '#ffffff', align: 'center' });
  }
  return y0 + ph;
}

function table(d, x, y, cols, rows, size = 8.5, rh = 13) {
  let cx = x;
  cols.forEach(c => { d.text(c.align === 'right' ? cx + c.w - 3 : cx, y, c.h, 7, { bold: true, color: MUTE, align: c.align || 'left' }); cx += c.w; });
  const tw = cols.reduce((n, c) => n + c.w, 0);
  d.stroke(LINE, 0.6).line(x, y + 4, x + tw, y + 4);
  rows.forEach((r, i) => {
    const yy = y + rh * (i + 1);
    let cx2 = x;
    cols.forEach((c, j) => {
      const v = r[j];
      if (v && typeof v === 'object' && v.dot) { d.fill(v.dot).circle(cx2 + 3.5, yy - 2.8, 3, 'f'); d.text(cx2 + 10, yy, v.t, size, { bold: !!r.bold }); }
      else d.text(c.align === 'right' ? cx2 + c.w - 3 : cx2, yy, v ?? '', size, { bold: !!r.bold, align: c.align || 'left' });
      cx2 += c.w;
    });
    d.stroke(LINE, 0.4).line(x, yy + 4, x + tw, yy + 4);
  });
  return y + rh * rows.length + 4;
}

/**
 * pens: session rows with _pitches. o: { player(id), team: name, colors: {type: hex}, viewOf(session), logo?: {jpeg, w, h} }
 * Returns the PDF as bytes (Uint8Array). Oldest pen first.
 */
export function pensToPDF(pens, o) {
  const d = new Pdf(); d.col = o.colors || {};
  if (o.logo && o.logo.jpeg && o.logo.w > 0 && o.logo.h > 0) d.img = o.logo;   // { jpeg: Uint8Array, w, h } pixels
  const sorted = pens.slice().sort((a, b) => (a.session_date + (a.created_at || '')).localeCompare(b.session_date + (b.created_at || '')));
  for (const s of sorted) {
    const pl = o.player(s.player_id) || {}, ps = (s._pitches || []).map(rowToPitch).sort((a, b) => a.seq - b.seq), k = stats(ps);
    const zoneMode = s.target_mode === 'zone', tgt = s.intended_enabled !== false && ps.some(p => p.t), velo = s.velo_enabled !== false && ps.some(p => p.velo);
    const view = (o.viewOf && o.viewOf(s)) || 'catcher';
    const header = cont => {
      d.page();
      let tx = 40;
      if (d.img) { const h = 26, w = Math.min(70, h * d.img.w / d.img.h); d.image(40, 46 - h, w, h); tx = 40 + w + 8; }
      d.text(tx, 44, String(o.team || '').toUpperCase(), 8.5, { bold: true, color: MUTE });
      d.text(PW - 40, 44, 'BULLPEN REPORT', 8.5, { bold: true, color: MUTE, align: 'right' });
      d.stroke(INK, 1.4).line(40, 51, PW - 40, 51);
      d.text(40, 78, nameOf(pl) + (cont ? ' (continued)' : ''), 21, { bold: true });
      d.text(40, 94, [fmtDate(s.session_date), pl.throws ? pl.throws + 'HP' : '', s.pen_type || 'Bullpen', tgt ? (zoneMode ? 'Zone targets' : 'Spot targets') : ''].filter(Boolean).join('  ·  '), 9.5, { color: MUTE });
    };
    header(false);
    const plotBottom = plot(d, s, ps, 40, 108, 232, view);
    // stats
    const cells = [[k.n, 'Pitches'], [k.sp + '%', 'Strike %']];
    if (velo && k.top) cells.push([k.top, 'Top velo']);
    if (tgt && k.miss) cells.push([k.miss + '"', 'Avg miss'], [k.on, zoneMode ? 'Hit %' : 'On spot']);
    cells.forEach(([v, l], i) => { const x = 292 + i * 56; d.text(x, 128, v, 16, { bold: true }); d.text(x, 140, l, 7.5, { color: MUTE }); });
    // by pitch type
    const types = [...new Set(ps.map(p => p.type))];
    const cols = [{ h: 'TYPE', w: 64 }, { h: 'P', w: 26, align: 'right' }, { h: 'K%', w: 34, align: 'right' }]
      .concat(velo ? [{ h: 'AVG', w: 36, align: 'right' }, { h: 'TOP', w: 32, align: 'right' }] : [], tgt ? [{ h: 'MISS', w: 38, align: 'right' }, { h: zoneMode ? 'HIT' : 'ON', w: 38, align: 'right' }] : []);
    const row = (label, list) => { const q = stats(list); return [label, q.n, q.sp + '%'].concat(velo ? [q.av, q.top] : [], tgt ? [q.miss ? q.miss + '"' : '', q.on] : []); };
    const rows = types.map(t => row({ dot: d.col[t] || '#888888', t }, ps.filter(p => p.type === t)));
    const tot = row('Total', ps); tot.bold = true; rows.push(tot);
    let y = table(d, 292, 166, cols, rows, 8.5, 14);
    // notes
    const nTop = y + 12, lines = wrap(s.notes, 9, 268), nH = Math.max(78, Math.min(plotBottom - nTop, 22 + lines.length * 11.5));
    d.stroke(LINE, 0.8).rect(292, nTop, 280, Math.max(nH, 40), 'S');
    d.text(299, nTop + 13, 'Notes', 8.5, { bold: true });
    lines.slice(0, Math.floor((nH - 20) / 11.5)).forEach((l, i) => d.text(299, nTop + 26 + i * 11.5, l, 9));
    // every pitch, in three columns (continues on another page if it doesn't fit)
    const logCols = [{ h: '#', w: 18, align: 'right' }, { h: 'TYPE', w: 44 }, { h: 'VELO', w: 32, align: 'right' }, { h: 'K/B', w: 28, align: 'right' }].concat(tgt ? [{ h: 'MISS', w: 40, align: 'right' }] : []);
    const logRow = p => { const m = p.t ? missOf(p.t, p.a) : null; return [p.seq, { dot: d.col[p.type] || '#888888', t: p.type }, p.velo ?? '', p.res === 'S' ? 'K' : p.res === 'B' ? 'B' : ''].concat(tgt ? [m ? (m.hit ? 'Hit' : m.d + '"') : ''] : []); };
    let rest = ps, top = Math.max(plotBottom, nTop + nH) + 26;
    while (rest.length) {
      const fit = Math.max(1, Math.floor((PH - 44 - top) / 12.5)), per = Math.min(fit, Math.ceil(rest.length / 3)), take = rest.slice(0, per * 3); rest = rest.slice(per * 3);
      for (let c = 0; c < 3; c++) { const chunk = take.slice(c * per, c * per + per); if (chunk.length) table(d, 40 + c * 182, top, logCols, chunk.map(logRow), 8, 12.5); }
      if (rest.length) { header(true); top = 120; }
    }
  }
  if (!d.pages.length) d.page().text(40, 60, 'No pens.', 12);
  return d.bytes();
}
