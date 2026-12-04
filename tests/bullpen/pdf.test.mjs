// Pen report PDF checks (made-up names only). Run: node tests/bullpen/pdf.test.mjs
import { pensToPDF } from '../../apps/bullpen/modules/bullpen/pdf.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const box = { intended_x_min: 2 / 3, intended_x_max: 1, intended_y_min: 0, intended_y_max: 1 / 3 };
const pen = (n, date, notes) => ({ id: 'p' + date, player_id: 'p1', session_date: date, target_mode: 'zone', intended_enabled: true, velo_enabled: true, notes, created_at: date + 'T16:00:00Z',
  _pitches: Array.from({ length: n }, (_, i) => ({ seq: i + 1, pitch_type: ['FB', 'SL'][i % 2], velo: 70 + i % 9, result: i % 3 ? 'Strike' : 'Ball', ...box, actual_x: 0.8, actual_y: 0.2 })) });
const o = { player: () => ({ first_name: 'Jake', last_name: 'Miller', jersey: '21', throws: 'R' }), team: 'Demo HS', colors: { FB: '#d1495b', SL: '#2a7fdb' } };
const str = u => Array.from(u, c => String.fromCharCode(c)).join('');
const a = str(pensToPDF([pen(30, '2026-12-04', 'Stay tall (slider) — “good” FB'), pen(12, '2026-12-01', '')], o));
ok(a.startsWith('%PDF-1.4') && a.trimEnd().endsWith('%%EOF'), 'a complete PDF file');
ok((a.match(/\/Type \/Page /g) || []).length === 2 && a.includes('/Count 2'), 'one Letter page per pen');
ok(a.indexOf('Dec 1, 2026') < a.indexOf('Dec 4, 2026'), 'oldest pen first');
ok(a.includes('(Stay tall \\(slider\\) - "good" FB)'), 'notes printed, with ( ) escaped and curly quotes made plain');
const x = a.indexOf('\nxref\n') + 1, off = +a.slice(a.lastIndexOf('startxref') + 10).trim().split('\n')[0];
ok(off === x, 'cross-reference table is where the file says');
const objs = [...a.slice(x).matchAll(/(\d{10}) 00000 n/g)].map(m => +m[1]);
ok(objs.every((o, i) => a.slice(o).startsWith(`${i + 1} 0 obj`)), 'every object starts where the index says');
const big = str(pensToPDF([pen(95, '2026-12-04', '')], o));
ok((big.match(/\/Type \/Page /g) || []).length === 2 && big.includes('Miller \\(continued\\)'), 'a very long pen continues its pitch list on a second page');
const jp = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDh6KKK+kPFP//Z', 'base64'));
const lg = str(pensToPDF([pen(10, '2026-12-04', '')], { ...o, logo: { jpeg: jp, w: 4, h: 2 } }));
ok(lg.includes('/Subtype /Image') && lg.includes('/DCTDecode') && lg.includes('/Im1 Do') && lg.includes('/XObject << /Im1'), 'team logo is drawn on the page');
const lx = lg.indexOf('\nxref\n') + 1, lo = [...lg.slice(lx).matchAll(/(\d{10}) 00000 n/g)].map(m => +m[1]);
ok(lo.every((v, i) => lg.slice(v).startsWith(`${i + 1} 0 obj`)), 'file index still right with a logo');
ok(!a.includes('/Im1'), 'no logo set means no image');
console.log(fails ? `${fails} FAILED` : 'all pdf checks passed'); process.exit(fails ? 1 : 0);
