// Spreadsheet export checks (made-up names only). Run: node tests/bullpen/export.test.mjs
import { pensToCSV, csvName, CSV_HEAD } from '../../apps/bullpen/modules/bullpen/export.js';
import { parseTable } from '../../apps/bullpen/js/importer.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const players = { p1: { first_name: 'Jake', last_name: 'Miller', jersey: '21', throws: 'R' } };
const pen = (id, date, notes, pitches) => ({ id, player_id: 'p1', session_date: date, pen_type: 'Bullpen', notes, created_at: date + 'T16:00:00Z', _pitches: pitches });
// zone target = middle-low box (x 1/3..2/3, y 0..1/3); one hit, one 3.4" high-and-away miss
const box = { intended_x_min: 1 / 3, intended_x_max: 2 / 3, intended_y_min: 0, intended_y_max: 1 / 3 };
const pens = [
  pen('b', '2026-12-04', 'Good "FB", stay tall', [
    { seq: 1, pitch_type: 'FB', velo: 78, result: 'Strike', ...box, actual_x: 0.5, actual_y: 0.2 },
    { seq: 2, pitch_type: 'SL', velo: null, result: 'Ball', ...box, actual_x: 0.5 + 3 / 17 + 1 / 6, actual_y: 1 / 3 + 1.6 / 24 },
  ]),
  pen('a', '2026-12-01', null, [{ seq: 1, pitch_type: 'CH', velo: 70, result: 'Ball', actual_x: 1.5, actual_y: -0.5 }]),
];
const csv = pensToCSV(pens, id => players[id]);
const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
ok(csv.startsWith('﻿') && lines[0].startsWith('Date,Pitcher,#,Throws'), 'Excel-friendly file with plain-English headers');
ok(lines.length === 4, `one row per pitch (${lines.length - 1})`);
ok(lines[1].startsWith('2026-12-01,Jake Miller,21,R,Bullpen,1,CH,70,Ball,,,'), 'oldest pen first; no target = blank target columns');
const r3 = lines[3];
ok(lines[2].includes(',"Zone -2.8 to 2.8 across, 18 to 26 high",Yes,0,0,0,'), 'zone target in inches, hit = Yes, miss 0');
ok(lines[2].endsWith('"Good ""FB"", stay tall"'), 'pen notes on the first pitch row, quotes escaped');
ok(/,SL,,Ball,.*,No,3\.4,3,1\.6,/.test(r3) && r3.endsWith(','), `miss distance and direction in inches (${r3})`);
const grid = parseTable(csv);
ok(grid.length === 4 && grid.every(r => r.length === CSV_HEAD.length), 'every row has every column (read back as a spreadsheet)');
ok(csvName(['Jake Miller', '2026-12-01', 'to-2026-12-04']) === 'bullpen-jake-miller-2026-12-01-to-2026-12-04.csv', 'tidy file name');
console.log(fails ? `${fails} FAILED` : 'all export checks passed'); process.exit(fails ? 1 : 0);
