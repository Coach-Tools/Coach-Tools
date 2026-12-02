// Bulk roster import parser checks (made-up names only). Run: node tests/bullpen/importer.test.mjs
import { buildImport, parseTable, throwsFrom, splitName } from '../../apps/bullpen/js/importer.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// 1. pasted from a spreadsheet (tabs), simple headers
let r = buildImport('First\tLast\t#\tThrows\tGrad\nJake\tMiller\t21\tR\t2027\nSam\tLee\t8\tLeft\t2028\n\tNobody\t9\tR\t2027');
ok(r.hasHeader && r.rows.length === 3, 'tab paste with headers reads 3 rows');
ok(r.rows[1].throws === 'L' && r.rows[1].grad === 2028 && r.rows[1].jersey === '8', '"Left" becomes L, grad and jersey kept');
ok(r.rows[2].status === 'error', 'row without a first name is flagged');

// 2. CSV in the program's multi-season roster layout
const csv = `Year,Team,#,Player,Class of,Grade,Ht (in),Wt,B/T,Pos,Name on roster
2025,JV,4,Tom Ash,2027,10,70,160,R/R,OF/RHP,Tom Ash
2026,Varsity,4,Tom Ash,2027,11,71,170,R/R,OF/RHP,Tom Ash
2026,Varsity,9,"Ray Cole",2028,10,,,L/L,LHP/1B,Ray Cole
2026,Varsity,12,Ben Dale,2026,12,,,R/R,SS,Ben Dale
2026,JV,15,A.J. Fox,2028,10,,,S/R,P,AJ Fox
2026,Varsity,22,Lou Gray,2027,11,,,,1B/RHP,Lou Gray`;
r = buildImport(csv, { year: '2026', pitchersOnly: true });
ok(r.years[0] === '2026' && r.levels.includes('JV') && r.hasPos, 'finds seasons, levels and positions');
ok(r.rows.map(x => x.first).join() === 'Tom,Ray,A.J.,Lou', `2026 pitchers only: ${r.rows.map(x => x.first)}`);
ok(r.rows[1].throws === 'L' && r.rows[3].throws === 'R' && r.rows[3].throwsKnown, 'throws from B/T, and from RHP in positions');
ok(r.rows[2].first === 'A.J.' && r.rows[2].last === 'Fox', 'full name is split into first and last');
r = buildImport(csv, { pitchersOnly: false });
ok(r.rows.filter(x => x.first === 'Tom').length === 1, 'same player in two seasons is added once');
r = buildImport(csv, { year: '2026', level: 'Varsity', pitchersOnly: false, roster: [{ first_name: 'Ray', last_name: 'Cole' }] });
ok(r.rows.length === 4 && r.rows.find(x => x.first === 'Ray').status === 'dupe', 'level filter, and players already on the roster are skipped');

// 3. no header row: just names, or loose columns
r = buildImport('Jake Miller\nSam Lee');
ok(!r.hasHeader && r.rows.length === 2 && r.rows[1].last === 'Lee' && !r.rows[1].throwsKnown, 'plain list of names works; throws flagged to check');
r = buildImport('21,Jake,Miller,R,2027\n8,Sam,Lee,L,2028');
ok(r.rows[0].jersey === '21' && r.rows[0].first === 'Jake' && r.rows[1].throws === 'L' && r.rows[1].grad === 2028, 'no-header columns are guessed');
r = buildImport('Name,Grad\n"Miller, Jake",27\nSam Lee,class of 28');
ok(r.rows[0].first === 'Jake' && r.rows[0].last === 'Miller' && r.rows[0].grad === 2027, '"Last, First" and 2-digit grad');
ok(r.rows[1].grad === null && /skipped/.test(r.rows[1].note), 'unreadable grad year is left blank with a note');
ok(parseTable('a,"b ""q"", c",d').length === 1 && parseTable('a,"b ""q"", c",d')[0][1] === 'b "q", c', 'quoted CSV cells');
ok(throwsFrom({ pos: 'LHP/OF' }) === 'L' && throwsFrom({ bt: 'L/R' }) === 'R' && splitName('.Alex Hall').first === 'Alex', 'helpers');
console.log(fails ? `${fails} FAILED` : 'all import checks passed'); process.exit(fails ? 1 : 0);
