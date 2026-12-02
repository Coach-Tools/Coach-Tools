// Bulk roster import: turns pasted spreadsheet rows or a CSV file into player rows.
// Pure functions (no DOM) so they can be tested in node.

// Split text into rows of cells. Tab-separated (pasted from Sheets/Excel) or comma CSV with quotes.
export function parseTable(text) {
  text = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n').filter(l => l.trim());
  if (!lines.length) return [];
  const delim = lines.some(l => l.includes('\t')) ? '\t' : lines.some(l => l.includes(',')) ? ',' : lines.some(l => l.includes(';')) ? ';' : '\t';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell.trim() === '') { q = true; cell = ''; }
    else if (c === delim) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell.trim()); rows.push(row);
  return rows.filter(r => r.some(c => c !== ''));
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9#]/g, '');
const HEAD = {
  first: ['first', 'firstname', 'fname', 'given', 'givenname'],
  last: ['last', 'lastname', 'lname', 'surname', 'familyname'],
  name: ['name', 'player', 'playername', 'fullname', 'athlete', 'nameonroster'],
  jersey: ['#', 'no', 'num', 'number', 'jersey', 'jersey#', 'jerseynumber', 'jerseyno', 'uniform', 'uniform#'],
  throws: ['throws', 't', 'throw', 'hand', 'arm', 'throwinghand'],
  bt: ['bt', 'battingthrowing', 'batsthrows'],
  grad: ['grad', 'gradyear', 'class', 'classof', 'graduation', 'graduationyear', 'yog', 'hsgrad'],
  pos: ['pos', 'position', 'positions', 'pos1'],
  year: ['year', 'season'],
  level: ['team', 'level', 'squad'],
};
const KNOWN = new Set(Object.values(HEAD).flat());

// Which column holds what. Returns null when the first row is not a header.
export function mapHeader(row) {
  const keys = row.map(norm);
  if (!keys.some(k => KNOWN.has(k))) return null;
  const map = {};
  for (const [field, names] of Object.entries(HEAD)) {
    const i = keys.findIndex(k => names.includes(k));
    if (i >= 0) map[field] = i;
  }
  // "Name on roster" is a second full-name column; only use it when there is no Player/Name
  return map;
}

export function throwsFrom({ throws, bt, pos }) {
  const t = norm(throws);
  if (/^(r|right|rhp|rh)$/.test(t)) return 'R';
  if (/^(l|left|lhp|lh)$/.test(t)) return 'L';
  const b = String(bt || '').toUpperCase().match(/^[RLSB]\s*[\/-]\s*([RL])/);
  if (b) return b[1];
  const p = String(pos || '').toUpperCase();
  const l = p.search(/LHP/), r = p.search(/RHP/);
  if (l >= 0 && (r < 0 || l < r)) return 'L';
  if (r >= 0) return 'R';
  return null;
}

export function isPitcher(pos) {
  return String(pos || '').toUpperCase().split(/[\/,\s]+/).some(t => /^(RHP|LHP|P|SP|RP)/.test(t));
}

export function splitName(full) {
  let s = String(full || '').replace(/^[^A-Za-zÀ-ÿ]+/, '').replace(/\s+/g, ' ').trim();
  if (!s) return { first: '', last: '' };
  if (s.includes(',')) { const [l, f] = s.split(',').map(x => x.trim()); return { first: f || l, last: f ? l : '' }; }
  const parts = s.split(' ');
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

export const nameKey = (first, last) => (norm(first) + '|' + norm(last));

function gradOf(v) {
  const s = String(v || '').trim();
  if (!s) return { grad: null };
  if (/^20\d\d$/.test(s)) return { grad: +s };
  if (/^'?\d\d$/.test(s)) return { grad: 2000 + +s.replace("'", '') };
  return { grad: null, bad: s };
}

// No header row: guess each cell by what it looks like.
function guessRow(cells) {
  const out = { names: [] };
  const LEVELS = /^(varsity|jv|9th|freshman|fr|so|jr|sr|team|8th)$/i;
  for (const c of cells) {
    if (!c) continue;
    if (/^20\d\d$/.test(c)) { out.grad = c; continue; }            // the last 20xx cell wins (Class of, not Year)
    if (/^(r|l|rhp|lhp|right|left)$/i.test(c)) { out.throws = c; continue; }
    if (/^[RLSB]\s*\/\s*[RL]$/i.test(c)) { out.bt = c; continue; }
    if (/^#?\d{1,2}$/.test(c)) { if (out.jersey == null) out.jersey = c.replace('#', ''); continue; }
    if (/(^|\/)(RHP|LHP|P|C|1B|2B|3B|SS|OF|INF|DH|UTIL|MIF)(\/|$)/i.test(c) && !/\s/.test(c)) { out.pos = c; continue; }
    if (/[A-Za-z]/.test(c) && !LEVELS.test(c) && out.names.length < 2) out.names.push(c);
  }
  return out;
}

/**
 * Turn raw text into candidate players.
 * opts: { year, level, pitchersOnly, roster: existing players }
 * Returns { rows, years, levels, hasPos, hasHeader }
 * each row: { first, last, jersey, throws, throwsKnown, grad, gradBad, pitcher, status: 'add'|'dupe'|'error', note }
 */
export function buildImport(text, opts = {}) {
  const table = parseTable(text);
  const res = { rows: [], years: [], levels: [], hasPos: false, hasHeader: false };
  if (!table.length) return res;
  const map = mapHeader(table[0]);
  res.hasHeader = !!map;
  const body = map ? table.slice(1) : table;
  const get = (r, f) => (map && map[f] != null ? r[map[f]] ?? '' : '');

  let recs = body.map((r, i) => {
    let rec;
    if (map) {
      let first = get(r, 'first'), last = get(r, 'last');
      if (!first && map.name != null) ({ first, last } = splitName(get(r, 'name')));
      else if (first && !last && first.includes(' ') && map.last == null) ({ first, last } = splitName(first));
      rec = { first, last, jersey: get(r, 'jersey').replace('#', ''), throwsRaw: get(r, 'throws'), bt: get(r, 'bt'), pos: get(r, 'pos'), gradRaw: get(r, 'grad'), year: get(r, 'year'), level: get(r, 'level') };
    } else {
      const g = guessRow(r);
      let first = '', last = '';
      if (g.names.length === 2 && !g.names[0].includes(' ') && !g.names[1].includes(' ')) [first, last] = g.names;
      else ({ first, last } = splitName(g.names[0]));
      rec = { first, last, jersey: g.jersey || '', throwsRaw: g.throws, bt: g.bt, pos: g.pos || '', gradRaw: g.grad || '', year: '', level: '' };
    }
    rec.line = i + (map ? 2 : 1);
    return rec;
  });

  res.hasPos = recs.some(r => r.pos);
  res.years = [...new Set(recs.map(r => r.year).filter(Boolean))].sort().reverse();
  res.levels = [...new Set(recs.map(r => r.level).filter(Boolean))];
  if (opts.year) recs = recs.filter(r => r.year === opts.year);
  if (opts.level) recs = recs.filter(r => r.level === opts.level);
  if (opts.pitchersOnly && res.hasPos) recs = recs.filter(r => isPitcher(r.pos));

  const have = new Set((opts.roster || []).map(p => nameKey(p.first_name, p.last_name)));
  const seen = new Map();
  for (const r of recs) {
    const t = throwsFrom({ throws: r.throwsRaw, bt: r.bt, pos: r.pos });
    const g = gradOf(r.gradRaw);
    const row = { first: r.first.trim(), last: (r.last || '').trim(), jersey: /^\d{1,3}$/.test(r.jersey) ? r.jersey : '', throws: t || 'R', throwsKnown: !!t, grad: g.grad, gradBad: g.bad || null, pitcher: isPitcher(r.pos), line: r.line, status: 'add', note: '' };
    if (!row.first) { row.status = 'error'; row.note = 'No name'; res.rows.push(row); continue; }
    const key = nameKey(row.first, row.last);
    if (have.has(key)) { row.status = 'dupe'; row.note = 'Already on roster'; }
    else if (seen.has(key)) { // same kid listed again (e.g. several seasons): keep the later row
      const prev = seen.get(key); prev.status = 'skip'; prev.note = 'Listed again below';
    }
    if (row.status === 'add') {
      const notes = [];
      if (!row.throwsKnown) notes.push('Throws not given — check it');
      if (row.gradBad) notes.push(`Grad year "${row.gradBad}" skipped`);
      row.note = notes.join(' · ');
      seen.set(key, row);
    }
    res.rows.push(row);
  }
  res.rows = res.rows.filter(r => r.status !== 'skip');
  return res;
}
