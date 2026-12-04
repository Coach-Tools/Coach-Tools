// Bullpen charting + pen summary screens (self-contained module).
// Everything outside this module comes in through `deps` (see createBullpen), so the
// module can move into the Team Hub by supplying the hub's own versions of these.
import {
  ZX, ZB, ZT, BALL_R, XE, YE, cellOf, areaFromCells, isZone, inZone, missOf,
  rowToPitch, pitchToRow, stats,
} from './geometry.js';
import { pensToCSV, csvName } from './export.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// drawing space: inches -> SVG units
// Drawing area: 24" either side of the plate's middle (15.5" past each edge), ground (0") up to 60" (18" above the zone),
// so an 18" miss still lands on the picture. Stored positions don't depend on this: only the drawing scale.
const W = 350, S = W / 48, YMIN = 0, H = Math.round(60 * S), X0 = W / 2;
const toPx = (p, v) => [X0 + p.x * S * (v === 'pitcher' ? -1 : 1), H - (p.y - YMIN) * S];
const fromPx = (px, py, v) => ({ x: +((px - X0) / S * (v === 'pitcher' ? -1 : 1)).toFixed(1), y: +((H - py) / S + YMIN).toFixed(1) });

const TEMPLATE = `
<section id="vChart" class="hide">
  <div class="prompt"><b id="pr"></b><span class="pbtns"><button class="sm" id="notesBtn">Notes</button><button class="sm" id="end">End pen</button></span></div>
  <div class="fig"><svg id="zone" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMid meet" role="img" aria-label="Strike zone, tap to mark"></svg>
    <div class="miss hide" id="miss"></div></div>
  <div class="ctl">
    <div class="chips" id="types"></div>
    <div class="addrow hide" id="addRow"><input id="newT" maxlength="4" placeholder="New pitch, e.g. SW" aria-label="New pitch type abbreviation" autocomplete="off"><button id="newOk">Add</button><button id="newX">Cancel</button></div>
    <div class="vpick" id="veloRow"></div>
    <div class="lastrow"><button id="undo">Undo</button><button id="swap">Clear</button><button id="call" aria-label="Strike or ball, tap to change"></button><button class="go" id="log" disabled>Log pitch</button></div>
  </div>
</section>
<section id="vSum" class="hide">
  <div class="card sumcard"><div class="sname"><h2 id="sTitle"></h2><button class="sm" id="sWho" aria-label="Wrong pitcher? Change">Change</button></div>
    <p class="note" id="sSub" style="margin:2px 0 10px"></p><div class="stats one" id="sStats"></div>
    <div class="pnotes hide" id="sNotes"><div class="pnh"><b>Notes</b><button class="linkbtn" type="button" id="sNotesEdit">Add notes</button></div><p id="sNotesTx"></p></div></div>
  <div class="chips" id="sF" style="margin-bottom:10px"></div>
  <div class="fig"><svg id="sZone" viewBox="0 0 ${W} ${H}" role="img" aria-label="All pitches in this pen"></svg></div>
  <div class="card" style="margin-top:14px"><div class="scroll"><table id="sTab"></table></div>
    <p class="note" id="sNote"></p></div>
  <div class="bar"><button id="sPrint">Print / PDF</button><button id="sCsv">Download</button><button id="sDel">Delete pen</button></div>
  <p class="note" id="copied"></p>
</section>
<section id="vPitcher" class="hide">
  <div class="card sumcard"><div class="sname"><h2 id="anTitle"></h2><button class="sm" id="anEdit">Edit pitcher</button></div>
    <p class="note" id="anSub" style="margin:2px 0 10px"></p>
    <div class="seg" id="anRange" style="margin-bottom:8px"><button data-r="all">All</button><button data-r="7">7 days</button><button data-r="30">30 days</button><button data-r="90">90 days</button></div>
    <div class="row2"><div><label for="anFrom">From</label><input type="date" id="anFrom"></div><div><label for="anTo">To</label><input type="date" id="anTo"></div></div>
    <div class="stats one" id="anStats" style="margin-top:12px"></div>
    <div class="dlbar"><button class="sm" id="anCsv">Download spreadsheet</button><button class="sm" id="anPrint">Print / PDF</button></div>
    <p class="note" id="anMsg" style="margin:6px 0 0"></p></div>
  <div class="card hide" id="anShare"><h2>Share with player</h2>
    <p class="note" style="margin-top:0">One link shows him all of his pens, including new ones as they're charted. No login. Anyone who has the link can see this pitcher's pens; turn it off anytime.</p>
    <div id="anShareBody"></div></div>
  <div class="chips" id="anF" style="margin-bottom:10px"></div>
  <div class="fig"><svg id="anZone" viewBox="0 0 ${W} ${H}" role="img" aria-label="Every pitch in this date range"></svg></div>
  <div class="card" style="margin-top:14px"><h2>By pitch type</h2><div class="scroll"><table id="anTab"></table></div><p class="note" id="anNote"></p></div>
  <div class="card"><h2>Pens</h2><div class="list" id="anPens"></div></div>
</section>
<section id="vPens" class="hide">
  <div class="card sumcard">
    <div class="seg" id="pnRange" style="margin-bottom:8px"><button data-r="1">Today</button><button data-r="7">7 days</button><button data-r="30">30 days</button><button data-r="90">90 days</button><button data-r="all">All</button></div>
    <div class="row2"><div><label for="pnFrom">From</label><input type="date" id="pnFrom"></div><div><label for="pnTo">To</label><input type="date" id="pnTo"></div></div>
    <label for="pnWho">Pitcher</label><select id="pnWho"></select>
    <div class="stats one" id="pnStats" style="margin-top:12px"></div>
    <div class="dlbar"><button class="sm" id="pnCsv">Download spreadsheet</button><button class="sm" id="pnPrint">Print / PDF</button></div>
    <p class="note" id="pnMsg" style="margin:6px 0 0"></p></div>
  <div class="card"><h2 id="pnHead">Pens</h2><div class="list" id="pnList"></div></div>
</section>
<div class="sheet hide" id="nSheet" role="dialog" aria-modal="true" aria-labelledby="nH">
  <div class="sheetin"><h2 id="nH">Pen notes</h2><p class="note" id="nWho" style="margin:0 0 8px"></p>
  <label for="nText" class="vh">Notes</label><textarea id="nText" rows="6" maxlength="2000" placeholder="What you worked on, cues, how it felt, what to work on next…" style="margin-bottom:12px"></textarea>
  <div class="bar"><button class="go" id="nSave" type="button">Save notes</button><button id="nX" type="button">Cancel</button></div></div>
</div>
<div class="sheet hide" id="sheet" role="dialog" aria-modal="true" aria-labelledby="shH">
  <div class="sheetin"><h2 id="shH">Who is pitching?</h2><p class="note" id="shN" style="margin:0 0 10px"></p>
  <div class="list" id="shL"></div><button id="shX" style="width:100%">Cancel</button></div>
</div>`;

/**
 * deps:
 *  root            element the module renders into
 *  show(id)        shell shows one view (vChart / vSum / its own) and sets body mode
 *  setHeader({titleHtml, metaHtml, onTitle, done})  shell header
 *  player(id)      -> {id, first_name, last_name, jersey, throws}
 *  players()       -> active players for the pitcher picker
 *  pitchTypes()    -> [{code, color}]
 *  addPitchType(code) -> saves a new team pitch type
 *  save(session)   persist the pen on the device (and queue upload)
 *  remove(session) delete the pen
 *  exit()          back to the shell's home screen
 *  canEdit(session)   may this user change this pen (e.g. the pitcher)?
 *  canDelete(session) may this user delete this pen?
 *  sessions()      -> every pen on this device for the team (for the pitcher page)
 *  isStaff()       -> owner/coach (shows "Edit pitcher")
 *  editPlayer(id)  open the shell's roster editor for a pitcher
 *  back()          leave the pitcher page (shell's roster); null = no Done button (player link view)
 *  pitcherTitle()  optional header title for the pitcher page (default "Pitcher")
 *  share           optional { get(playerId), create(playerId), revoke(linkId), url(token) } for coaches
 */
export function createBullpen(deps) {
  deps.root.insertAdjacentHTML('beforeend', TEMPLATE);
  const $ = id => deps.root.querySelector('#' + id);
  const pname = p => [p.jersey ? '#' + p.jersey : '', p.first_name, p.last_name].filter(Boolean).join(' ');
  const colors = () => Object.fromEntries(deps.pitchTypes().map(t => [t.code, t.color]));
  let COL = colors();

  let cur = null, pitches = [], draft = null, sumSess = null, sumPitches = [], sumF = null;
  let vBase = null, endArm = null, toastTimer = null, justLogged = false;
  const newDraft = () => ({ id: null, t: null, a: null, type: null, velo: null, res: null, fresh: null });
  const tmode = () => cur.target_mode;
  const view = s => s._view || 'catcher';

  function persist() {
    cur._pitches = pitches.map(p => pitchToRow(p, cur.id));
    deps.save(cur);
  }

  // ---------- drawing
  function zoneBase(v) {
    const [zl, zt] = toPx({ x: -ZX, y: ZT }, 'catcher'), [zr, zb] = toPx({ x: ZX, y: ZB }, 'catcher'), w = zr - zl, h = zb - zt;
    const [sl, stp] = toPx({ x: -ZX - 3, y: ZT + 3 }, 'catcher'), [sr, sb] = toPx({ x: ZX + 3, y: ZB - 3 }, 'catcher');
    let g = `<rect class="bgz" x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12"/><rect class="sh" x="${sl}" y="${stp}" width="${sr - sl}" height="${sb - stp}"/>`;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g += `<rect class="zb" x="${zl + i * w / 3}" y="${zt + j * h / 3}" width="${w / 3}" height="${h / 3}"/>`;
    g += `<rect class="zo" x="${zl}" y="${zt}" width="${w}" height="${h}"/>`;
    const pt = H - 26, pm = H - 15, pb = H - 4;   // home plate at the bottom (ground level)
    g += v === 'pitcher' ? `<polygon class="pl" points="${zl},${pb} ${zr},${pb} ${zr},${pm} ${X0},${pt} ${zl},${pm}"/>` : `<polygon class="pl" points="${zl},${pt} ${zr},${pt} ${zr},${pm} ${X0},${pb} ${zl},${pm}"/>`;
    const L = v === 'pitcher' ? '1B side' : '3B side', R = v === 'pitcher' ? '3B side' : '1B side';
    return g + `<text class="lb" x="6" y="${H - 6}" style="font-size:13px">${L}</text><text class="lb" x="${W - 6}" y="${H - 6}" text-anchor="end" style="font-size:13px">${R}</text><text class="lb" x="8" y="20">${v === 'pitcher' ? "Pitcher's view" : "Catcher's view"}</text>`;
  }
  function zoneTarget(t, v) {
    const yTop = YMIN + H / S;
    const [x1, y1] = toPx({ x: Math.max(t.x1, -W / 2 / S), y: Math.min(t.y2, yTop) }, v), [x2, y2] = toPx({ x: Math.min(t.x2, W / 2 / S), y: Math.max(t.y1, YMIN) }, v);
    return `<rect class="tz" x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}" rx="4"/>`;
  }
  function ringLines(v) {
    let g = '';
    for (const x of XE.slice(1, 5)) { const [px] = toPx({ x, y: 30 }, v); g += `<line class="rl" x1="${px}" y1="0" x2="${px}" y2="${H}"/>`; }
    for (const y of YE.slice(1, 5)) { const [, py] = toPx({ x: 0, y }, v); g += `<line class="rl" x1="0" y1="${py}" x2="${W}" y2="${py}"/>`; }
    return g;
  }
  function mark(p, v, opt = {}) {
    let g = ''; const [ax, ay] = toPx(p.a, v), r = BALL_R * S, c = COL[p.type] || '#888';
    if (p.t && !isZone(p.t)) {
      const [tx, ty] = toPx(p.t, v);
      if (opt.lines !== false) g += `<line x1="${tx}" y1="${ty}" x2="${ax}" y2="${ay}" stroke="${c}" stroke-width="2.5" stroke-dasharray="5 5" opacity=".75"/>`;
      if (opt.targets) g += `<circle class="tg" cx="${tx}" cy="${ty}" r="10" opacity=".5"/>`;
    }
    g += `<g class="${opt.fresh ? 'new' : ''}"><circle cx="${ax}" cy="${ay}" r="${r}" fill="${c}" opacity="${opt.op ?? .92}" stroke="#fff" stroke-width="${opt.ring || 1.5}"/>`;
    if (opt.num) g += `<text x="${ax}" y="${ay + r * 0.42}" text-anchor="middle" fill="#fff" opacity="${opt.op ? Math.min(1, opt.op + .3) : 1}" style="font:700 ${Math.round(r * 1.15)}px Barlow,sans-serif">${p.seq}</text>`;
    return g + '</g>';
  }
  function target(t, v) {
    if (isZone(t)) return zoneTarget(t, v);
    const [x, y] = toPx(t, v);
    return `<g><circle class="tg" cx="${x}" cy="${y}" r="19"/><line class="tg" x1="${x - 30}" y1="${y}" x2="${x + 30}" y2="${y}"/><line class="tg" x1="${x}" y1="${y - 30}" x2="${x}" y2="${y + 30}"/></g>`;
  }

  // miss panel sits in the open space right of the zone when there is room
  function placeMiss() {
    const f = $('zone').parentElement, fw = f.clientWidth, fh = f.clientHeight, sc = Math.min(fw / W, fh / H), gut = fw - W * sc, box = $('miss');
    if (gut >= 78) { box.style.setProperty('--mw', Math.min(gut - 6, 120) + 'px'); box.style.top = ((fh - H * sc) / 2 + 6) + 'px'; }
    else { box.style.setProperty('--mw', '86px'); box.style.top = ((fh - H * sc) / 2 + 4) + 'px'; }
  }
  new ResizeObserver(() => { if (cur) placeMiss(); }).observe($('zone').parentElement);

  function renderMiss() {
    const box = $('miss'), zone = tmode() === 'zone', armNeg = (deps.player(cur.player_id)?.throws || 'R') === 'R';
    const l = pitches[pitches.length - 1], old = !draft.a;
    const p = old ? l : draft;
    if (!p || !p.a) { box.classList.add('hide'); return; }
    let h = old ? `<small>#${p.seq} ${esc(p.type)}${p.velo ? ' · ' + p.velo : ''}</small>` : `<small>${zone ? 'Target' : 'Miss'}</small>`;
    if (cur.intended_enabled && p.t) {
      const { dx, dy, d, hit } = missOf(p.t, p.a);
      if (isZone(p.t) && hit) h += '<b>Hit</b>';
      else {
        h += `<b>${d.toFixed(1)}"</b>`;
        if (Math.abs(dy) >= .5) h += `<span>${Math.abs(dy).toFixed(1)}" ${dy > 0 ? 'up' : 'down'}</span>`;
        if (Math.abs(dx) >= .5) h += `<span>${Math.abs(dx).toFixed(1)}" ${(dx < 0) === armNeg ? 'arm' : 'glove'}</span>`;
      }
    } else if (!old) { box.classList.add('hide'); return; }
    if (old) h += `<span>${p.res === 'S' ? 'Strike' : 'Ball'}</span>`;
    if (old && justLogged) h += '<button id="missU">Undo</button>';
    box.innerHTML = h; box.classList.remove('hide');
    box.classList.toggle('old', old && !justLogged); box.classList.toggle('flash', old && justLogged);
    if (old && justLogged) $('missU').onclick = undo;
    placeMiss();
  }

  // ---------- charting
  function startChart(s) {
    cur = s; pitches = (s._pitches || []).map(rowToPitch).sort((a, b) => a.seq - b.seq);
    draft = newDraft(); vBase = null; COL = colors();
    $('veloRow').classList.toggle('hide', !s.velo_enabled);
    drawTypes(); $('addRow').classList.add('hide'); justLogged = false; notesLabel();
    deps.show('vChart'); renderChart();
  }
  function drawTypes() {
    $('types').innerHTML = deps.pitchTypes().map(t => `<button data-t="${esc(t.code)}" style="border-color:${esc(t.color)}">${esc(t.code)}</button>`).join('') + '<button class="add" data-add="1" aria-label="Add a pitch type">+</button>';
  }
  function addType() {
    const t = $('newT').value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 4); if (!t) return;
    if (!COL[t]) { deps.addPitchType(t); COL = colors(); }
    draft.type = t; vBase = null; $('newT').value = ''; $('addRow').classList.add('hide'); drawTypes(); renderChart();
  }
  $('newOk').onclick = addType; $('newT').onkeydown = e => { if (e.key === 'Enter') addType(); };
  $('newX').onclick = () => $('addRow').classList.add('hide');
  const lastVelo = type => { const p = pitches.filter(p => p.type === type && p.velo).pop(); return p ? p.velo : null; };
  function renderVelo() {
    if (!cur.velo_enabled) return;
    const any = pitches.filter(p => p.velo).pop();
    const b = vBase ?? Math.round(draft.velo ?? lastVelo(draft.type) ?? (draft.type ? (draft.type === 'FB' ? 78 : 68) : any ? any.velo : 75)); vBase = b;
    const vals = [b - 2, b - 1, b, b + 1, b + 2];
    $('veloRow').innerHTML = '<button class="nav" data-sh="-5" aria-label="Lower velos">‹</button>' + vals.map(v => `<button data-v="${v}" aria-pressed="${draft.velo === v}">${v}</button>`).join('') + '<button class="nav" data-sh="5" aria-label="Higher velos">›</button>';
  }
  function renderChart() {
    const pl = deps.player(cur.player_id) || {}, k = stats(pitches), v = view(cur);
    deps.setHeader({
      titleHtml: `<button id="whoBtn" aria-label="Pitcher: ${esc(pname(pl))}. Tap to change"><span>${esc(pname(pl))}</span><i>▾</i></button>`,
      onTitle: () => pickPitcher(cur, renderChart),
      metaHtml: `<b>Bullpen</b><br>${esc(pl.throws || '')}HP · ${k.n} P · ${k.sp}% K`,
    });
    const need = cur.intended_enabled && !draft.t ? 't' : !draft.a ? 'a' : !draft.type ? 'type' : '';
    $('pr').textContent = { t: tmode() === 'zone' ? 'Tap or drag a target' : 'Tap the target', a: 'Tap where it landed', type: 'Pick the pitch type' }[need] || 'Log it, or drag to adjust';
    const last = pitches.slice(-6);
    let g = zoneBase(v) + (cur.intended_enabled && tmode() === 'zone' ? ringLines(v) : '');
    last.forEach((p, i) => g += mark(p, v, { lines: false, num: true, op: i === last.length - 1 ? .55 : .22, ring: i === last.length - 1 ? 3 : 1 }));
    if (draft.t) g += target(draft.t, v);
    if (draft.a) g += mark({ ...draft, seq: draftSeq() }, v, { num: true, fresh: draft.fresh === 'a' });
    $('zone').innerHTML = g; renderMiss();
    for (const b of $('types').children) { const on = b.dataset.t === draft.type; b.setAttribute('aria-pressed', on); b.style.background = on ? COL[b.dataset.t] : ''; }
    const auto = draft.a ? (inZone(draft.a) ? 'S' : 'B') : null, res = draft.res || auto;
    const call = $('call'); call.className = res === 'S' ? 's' : res === 'B' ? 'b' : ''; call.disabled = !res;
    call.innerHTML = res ? `${res === 'S' ? 'Strike' : 'Ball'}<small>${draft.res ? 'tap to flip' : 'auto'}</small>` : 'S / B';
    renderVelo();
    $('log').textContent = draft.type ? `Log ${draft.type}${draft.velo ? ' · ' + draft.velo : ''}` : 'Log pitch';
    $('log').disabled = !!need; $('undo').disabled = !pitches.length;
    const canReuse = cur.intended_enabled && !draft.t && !draft.a && pitches.some(p => p.t), sw = $('swap');
    sw.textContent = canReuse ? 'Reuse target' : 'Clear'; sw.classList.toggle('reuse', canReuse); sw.disabled = !canReuse && !draft.t && !draft.a;
  }
  const draftSeq = () => (pitches.length ? pitches[pitches.length - 1].seq : 0) + 1;

  // a tap places a mark only on release, and only if the finger barely moved
  const zpt = e => { const z = $('zone'), pt = z.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(z.getScreenCTM().inverse()); };
  let pend = null, drag = null, zStart = null;
  const clampQ = q => ({ x: Math.max(0, Math.min(W, q.x)), y: Math.max(0, Math.min(H, q.y)) });
  const zone = $('zone');
  zone.addEventListener('pointerdown', e => {
    if (!cur || !e.isPrimary) return; const q = zpt(e), cq = clampQ(q);
    const near = k => { if (!draft[k] || isZone(draft[k])) return 99; const [x, y] = toPx(draft[k], view(cur)); return Math.hypot(x - q.x, y - q.y); };
    const dt = near('t'), da = near('a');
    pend = { x: e.clientX, y: e.clientY, q, cell: cellOf(fromPx(cq.x, cq.y, view(cur))), grab: Math.min(dt, da) < 36 ? (dt <= da ? 't' : 'a') : null };
    zone.setPointerCapture(e.pointerId);
  });
  zone.addEventListener('pointermove', e => {
    if (drag === 'zone') { const q = clampQ(zpt(e)); draft.t = areaFromCells(zStart, cellOf(fromPx(q.x, q.y, view(cur)))); renderChart(); return; }
    if (drag) { const q = clampQ(zpt(e)); draft[drag] = fromPx(q.x, q.y, view(cur)); draft.res = null; renderChart(); return; }
    if (!pend) return;
    if (Math.hypot(e.clientX - pend.x, e.clientY - pend.y) > 10) {
      if (pend.grab) { drag = pend.grab; draft.fresh = null; }
      else if (cur.intended_enabled && tmode() === 'zone') { drag = 'zone'; zStart = pend.cell; draft.t = areaFromCells(zStart, zStart); draft.fresh = null; hideToast(); renderChart(); }
      pend = null;
    }
  });
  zone.addEventListener('pointerup', () => {
    if (drag) { drag = null; return; }
    if (!pend) return; const p0 = pend, q = clampQ(p0.q), p = fromPx(q.x, q.y, view(cur)); pend = null;
    if (cur.intended_enabled && !draft.t) { draft.t = tmode() === 'zone' ? areaFromCells(p0.cell, p0.cell) : p; draft.fresh = 't'; }
    else { draft.a = p; draft.fresh = 'a'; }
    draft.res = null; hideToast(); renderChart();
  });
  zone.addEventListener('pointercancel', () => { drag = null; pend = null; });
  $('types').onclick = e => {
    if (e.target.dataset.add) { $('addRow').classList.remove('hide'); $('newT').focus(); return; }
    const t = e.target.dataset.t; if (!t) return;
    if (t !== draft.type) { const had = draft.type; draft.type = t; if (had) draft.velo = null; if (draft.velo == null) vBase = null; }
    renderChart();
  };
  $('veloRow').onclick = e => {
    const d = e.target.dataset;
    if (d.sh) { vBase += +d.sh; renderChart(); return; }
    if (d.v) { const v = +d.v; draft.velo = draft.velo === v ? null : v; renderChart(); }
  };
  $('call').onclick = () => {
    if (!draft.a) return; const auto = inZone(draft.a) ? 'S' : 'B', now = draft.res || auto, nx = now === 'S' ? 'B' : 'S';
    draft.res = nx === auto ? null : nx; renderChart();
  };
  $('swap').onclick = () => {
    if ($('swap').classList.contains('reuse')) { const l = pitches.filter(p => p.t).pop(); if (l) { draft.t = { ...l.t }; draft.fresh = null; } }
    else { draft.t = null; draft.a = null; draft.res = null; }
    renderChart();
  };
  function hideToast() { clearTimeout(toastTimer); if (justLogged) { justLogged = false; if (cur) renderMiss(); } }
  $('log').onclick = () => {
    const auto = inZone(draft.a) ? 'S' : 'B';
    const p = {
      id: draft.id || crypto.randomUUID(), seq: draftSeq(), type: draft.type,
      t: cur.intended_enabled ? draft.t : null, a: draft.a, velo: cur.velo_enabled ? draft.velo : null,
      res: draft.res || auto, over: !!draft.res && draft.res !== auto,
    };
    // a re-logged (undone) pitch keeps its id, so it is no longer waiting to be deleted
    cur._deleted = (cur._deleted || []).filter(id => id !== p.id);
    pitches.push(p); persist(); draft = newDraft(); vBase = null; renderChart();
    clearTimeout(toastTimer); justLogged = true; renderMiss(); toastTimer = setTimeout(hideToast, 3000);
  };
  // undo brings the last pitch back to fix, keeping its id
  function undo() {
    const p = pitches.pop(); if (!p) return;
    cur._deleted = [...new Set([...(cur._deleted || []), p.id])];
    persist(); hideToast();
    draft = { id: p.id, t: p.t, a: p.a, type: p.type, velo: p.velo, res: p.over ? p.res : null, fresh: null }; vBase = null; renderChart();
  }
  $('undo').onclick = undo;
  $('end').onclick = () => {
    if (!endArm) { $('end').textContent = 'Tap to end'; $('end').classList.add('warn'); endArm = setTimeout(() => { endArm = null; $('end').textContent = 'End pen'; $('end').classList.remove('warn'); }, 3000); return; }
    clearTimeout(endArm); endArm = null; $('end').textContent = 'End pen'; $('end').classList.remove('warn');
    hideToast(); const s = cur; cur = null;
    if (!pitches.length && !(s._pitches || []).length) { deps.remove(s); deps.exit(); return; }   // nothing charted: discard
    s._done = true; cur = s; persist(); cur = null; openSummary(s);
  };

  // ---------- wrong pitcher: move the whole pen to the right one
  function pickPitcher(sess, after) {
    const n = (sess._pitches || []).length;
    $('shN').textContent = n ? (n === 1 ? 'The 1 pitch' : `All ${n} pitches`) + ' in this pen will move to the pitcher you pick.' : '';
    $('shL').innerHTML = deps.players().map(p => `<button data-p="${esc(p.id)}" class="${p.id === sess.player_id ? 'on' : ''}"><span>${esc(pname(p))}</span><span>${esc(p.throws || '')}HP${p.id === sess.player_id ? ' · current' : ''}</span></button>`).join('');
    $('sheet').classList.remove('hide');
    $('shL').onclick = e => { const b = e.target.closest('button'); if (!b) return; sess.player_id = b.dataset.p; deps.save(sess); $('sheet').classList.add('hide'); after(); };
  }
  $('shX').onclick = () => $('sheet').classList.add('hide');
  $('sheet').onclick = e => { if (e.target.id === 'sheet') $('sheet').classList.add('hide'); };
  $('sWho').onclick = () => pickPitcher(sumSess, renderSum);

  // ---------- pen notes (charting screen + summary). Not in the player link.
  let notesFor = null, notesAfter = null;
  function openNotes(sess, after) {
    notesFor = sess; notesAfter = after;
    $('nWho').textContent = pname(deps.player(sess.player_id) || {}) + ' · ' + new Date(sess.session_date + 'T12:00').toLocaleDateString();
    $('nText').value = sess.notes || '';
    $('nSheet').classList.remove('hide'); $('nText').focus();
  }
  const closeNotes = () => { $('nSheet').classList.add('hide'); notesFor = null; };
  $('nX').onclick = closeNotes;
  $('nSheet').onclick = e => { if (e.target.id === 'nSheet') closeNotes(); };
  $('nSave').onclick = () => {
    const s = notesFor; if (!s) return;
    s.notes = $('nText').value.trim() || null;
    if (s === cur) persist(); else deps.save(s);
    const after = notesAfter; closeNotes(); after && after();
  };
  const notesLabel = () => { $('notesBtn').textContent = cur && cur.notes ? 'Notes ✓' : 'Notes'; };
  $('notesBtn').onclick = () => cur && openNotes(cur, notesLabel);
  $('sNotesEdit').onclick = () => openNotes(sumSess, renderSum);

  // ---------- summary
  let sumBack = null;
  function openSummary(s, opts = {}) {
    sumSess = s; sumF = null; COL = colors(); sumBack = opts.back || null;
    sumPitches = (s._pitches || []).map(rowToPitch).sort((a, b) => a.seq - b.seq);
    const types = [...new Set(sumPitches.map(p => p.type))];
    $('sF').innerHTML = ['All', ...types].map(t => `<button data-f="${esc(t)}" style="border-color:${COL[t] || '#888'}">${esc(t)}</button>`).join('');
    $('sF').style.gridTemplateColumns = `repeat(${types.length + 1},minmax(0,1fr))`;
    $('sDel').textContent = 'Delete pen'; delArm = null;
    $('sDel').classList.toggle('hide', !deps.canDelete(s));
    $('sWho').classList.toggle('hide', !deps.canEdit(s));
    deps.show('vSum'); renderSum();
  }
  function renderSum() {
    const s = sumSess, pl = deps.player(s.player_id) || {}, k = stats(sumPitches), zoneMode = s.target_mode === 'zone';
    deps.setHeader({ titleHtml: 'Pen summary', metaHtml: '<button class="hbtn" id="hDone">Done</button>', done: sumBack || deps.exit });
    $('sTitle').textContent = pname(pl);
    $('sSub').textContent = [new Date(s.session_date + 'T12:00').toLocaleDateString(), pl.throws ? pl.throws + 'HP' : '', s.pen_type !== 'Bullpen' ? s.pen_type : '',
      s.intended_enabled ? (zoneMode ? 'Zone targets' : 'Spot targets') : ''].filter(Boolean).join(' · ');
    const cells = [[k.n, 'Pitches'], [k.sp + '%', 'Strike %']];
    if (s.velo_enabled && k.top) cells.push([k.top, 'Top velo']);
    if (s.intended_enabled && k.miss) cells.push([k.miss + '"', 'Avg miss'], [k.on, zoneMode ? 'Hit %' : 'On spot']);
    const canNote = deps.canEdit(s);
    $('sNotes').classList.toggle('hide', !s.notes && !canNote);
    $('sNotesTx').textContent = s.notes || ''; $('sNotesTx').classList.toggle('hide', !s.notes);
    $('sNotesEdit').textContent = s.notes ? 'Edit' : 'Add notes'; $('sNotesEdit').classList.toggle('hide', !canNote);
    $('sNote').textContent = !s.intended_enabled ? '' : zoneMode ? 'Hit = pitch landed in the target zone. Miss = inches outside the target zone (0 for a hit).' : 'Miss = inches from target to where the pitch ended up. On spot = within 6 in.';
    $('sStats').innerHTML = cells.map(([b, l]) => `<div><b>${esc(b)}</b>${l}</div>`).join('');
    for (const b of $('sF').children) { const on = (b.dataset.f === 'All' && !sumF) || b.dataset.f === sumF; b.setAttribute('aria-pressed', on); b.style.background = on ? (COL[b.dataset.f] || 'var(--ink)') : ''; b.style.color = on ? (COL[b.dataset.f] ? '#fff' : 'var(--bg)') : ''; }
    const ps = sumPitches.filter(p => !sumF || p.type === sumF);
    $('sZone').innerHTML = zoneBase(view(s)) + ps.map(p => mark(p, view(s), { targets: true, num: true })).join('');
    const types = [...new Set(sumPitches.map(p => p.type))];
    const head = ['Type', 'P', 'K%'].concat(s.velo_enabled ? ['Avg', 'Top'] : [], s.intended_enabled ? ['Miss', zoneMode ? 'Hit' : 'On spot'] : []);
    const row = (n, ps) => { const q = stats(ps); return [n, q.n, q.sp + '%'].concat(s.velo_enabled ? [q.av, q.top] : [], s.intended_enabled ? [q.miss && q.miss + '"', q.on] : []); };
    const rows = types.map(t => row(`<span class="dot" style="background:${COL[t] || '#888'}"></span>${esc(t)}`, sumPitches.filter(p => p.type === t)));
    rows.push(row('<b>Total</b>', sumPitches));
    $('sTab').innerHTML = `<tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>` + rows.map(r => `<tr>${r.map((c, i) => `<td>${i ? esc(c) : c}</td>`).join('')}</tr>`).join('');
    $('copied').textContent = '';
  }
  $('sF').onclick = e => { const f = e.target.dataset.f; if (!f) return; sumF = f === 'All' ? null : f; renderSum(); };
  $('sCsv').onclick = () => downloadPens([sumSess], [plainName(deps.player(sumSess.player_id) || {}), sumSess.session_date], $('copied'));
  $('sPrint').onclick = () => printPens([sumSess]);

  // ---------- downloads (CSV) and printing (one page per pen; the device's Print / Save as PDF)
  const plainName = p => [p.first_name, p.last_name].filter(Boolean).join(' ');
  const fmtDate = d => new Date(d + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  function downloadPens(pens, nameParts, msgEl) {
    if (!pens.length) { if (msgEl) msgEl.textContent = 'No pens to download.'; return; }
    const blob = new Blob([pensToCSV(pens, deps.player)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = csvName(nameParts);
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    if (msgEl) msgEl.textContent = `Downloaded ${pens.length} ${pens.length === 1 ? 'pen' : 'pens'}. Opens in Excel, Google Sheets or Numbers.`;
  }
  function typeTable(ps, velo, tgt, zoneMode) {
    const types = [...new Set(ps.map(p => p.type))];
    const head = ['Type', 'P', 'K%'].concat(velo ? ['Avg', 'Top'] : [], tgt ? ['Miss', zoneMode ? 'Hit' : 'On tgt'] : []);
    const row = (n, list) => { const q = stats(list); return [n, q.n, q.sp + '%'].concat(velo ? [q.av, q.top] : [], tgt ? [q.miss && q.miss + '"', q.on] : []); };
    const rows = types.map(t => row(`<span class="dot" style="background:${COL[t] || '#888'}"></span>${esc(t)}`, ps.filter(p => p.type === t)));
    rows.push(row('<b>Total</b>', ps));
    return `<tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>` + rows.map(r => `<tr>${r.map((c, i) => `<td>${i ? esc(c) : c}</td>`).join('')}</tr>`).join('');
  }
  function penSheet(s) {
    const pl = deps.player(s.player_id) || {}, ps = (s._pitches || []).map(rowToPitch).sort((a, b) => a.seq - b.seq), k = stats(ps), v = view(s);
    const zoneMode = s.target_mode === 'zone', tgt = s.intended_enabled && ps.some(p => p.t), velo = s.velo_enabled && ps.some(p => p.velo);
    const team = deps.teamInfo ? deps.teamInfo() : {};
    const cells = [[k.n, 'Pitches'], [k.sp + '%', 'Strike %']];
    if (velo && k.top) cells.push([k.top, 'Top velo']);
    if (tgt && k.miss) cells.push([k.miss + '"', 'Avg miss'], [k.on, zoneMode ? 'Hit %' : 'On spot']);
    const chunks = (a, n) => { const k = Math.ceil(a.length / n) || 1; return Array.from({ length: n }, (_, i) => a.slice(i * k, i * k + k)).filter(c => c.length); };
    const log = ps.map(p => { const m = p.t ? missOf(p.t, p.a) : null; return `<tr><td>${p.seq}</td><td><span class="dot" style="background:${COL[p.type] || '#888'}"></span>${esc(p.type)}</td><td>${p.velo ?? ''}</td><td>${p.res === 'S' ? 'K' : p.res === 'B' ? 'B' : ''}</td>${tgt ? `<td>${m ? (m.hit ? 'Hit' : m.d + '"') : ''}</td>` : ''}</tr>`; });
    return `<section class="psheet">
      <div class="ph"><span class="pht">${team.logo ? `<img src="${esc(team.logo)}" alt="">` : ''}${esc(team.name || '')}</span><span>Bullpen report</span></div>
      <h1>${esc(pname(pl))}</h1>
      <p class="psub">${esc([fmtDate(s.session_date), pl.throws ? pl.throws + 'HP' : '', s.pen_type || 'Bullpen', tgt ? (zoneMode ? 'Zone targets' : 'Spot targets') : '', v === 'pitcher' ? "Pitcher's view" : "Catcher's view"].filter(Boolean).join(' · '))}</p>
      <div class="pgrid">
        <svg class="pz" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pitch locations">${zoneBase(v)}${ps.map(p => mark(p, v, { targets: true, num: true })).join('')}</svg>
        <div><div class="pstats">${cells.map(([b, l]) => `<div><b>${esc(b)}</b>${l}</div>`).join('')}</div>
          <table class="ptab">${typeTable(ps, velo, tgt, zoneMode)}</table>
          <div class="pnotesP"><b>Notes</b><p>${esc(s.notes || '')}</p></div></div>
      </div>
      <div class="plogs">${chunks(log, 3).map(rows => `<table class="plog"><tr><th>#</th><th>Type</th><th>Velo</th><th>K/B</th>${tgt ? '<th>Miss</th>' : ''}</tr>${rows.join('')}</table>`).join('')}</div>
    </section>`;
  }
  function printPens(pens) {
    if (!pens.length) return;
    COL = colors();
    let area = document.getElementById('printArea');
    if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.append(area); }
    const ordered = pens.slice().sort((a, b) => (a.session_date + (a.created_at || '')).localeCompare(b.session_date + (b.created_at || '')));
    area.innerHTML = ordered.map(penSheet).join('');
    const done = () => { area.innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  }

  let delArm = null;
  $('sDel').onclick = () => {
    if (!delArm) { $('sDel').textContent = 'Tap again to delete'; delArm = setTimeout(() => { delArm = null; $('sDel').textContent = 'Delete pen'; }, 3000); return; }
    clearTimeout(delArm); delArm = null; deps.remove(sumSess); (sumBack || deps.exit)();
  };

  // ---------- pitcher page: every pen for one pitcher, totals for any date range
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let anId = null, anF = null, anRangeKey = 'all';
  function openPitcher(playerId) {
    anId = playerId; anF = null; COL = colors();
    if (!anRangeKey) anRangeKey = 'all';
    setRange(anRangeKey);
    deps.show('vPitcher'); renderPitcher(); renderShare();
  }
  // coaches: create / copy / turn off the player's link
  let shareArm = null;
  async function renderShare() {
    const card = $('anShare'), body = $('anShareBody');
    if (!deps.share || !deps.isStaff()) { card.classList.add('hide'); return; }
    card.classList.remove('hide'); body.innerHTML = '<p class="note">Loading…</p>';
    const id = anId;
    let link;
    try { link = await deps.share.get(id); }
    catch (e) { body.innerHTML = '<p class="note">Connect to the internet to share pens with this pitcher.</p>'; return; }
    if (id !== anId) return;
    if (!link) {
      body.innerHTML = '<button class="go" id="anShareMake">Create his link</button><p class="err" id="anShareErr"></p>';
      $('anShareMake').onclick = async () => {
        try { await deps.share.create(id); renderShare(); }
        catch (e) { $('anShareErr').textContent = /not on this team|violates/.test(e.message) ? 'This pitcher hasn\'t uploaded yet. Try again once the app says All synced.' : e.message; }
      };
      return;
    }
    const url = deps.share.url(link.token);
    body.innerHTML = `<div class="invite" id="anShareUrl">${esc(url)}</div><div class="bar"><button id="anShareCopy">Copy link</button><button id="anShareOff">Turn off link</button></div><p class="note" id="anShareMsg"></p>`;
    $('anShareCopy').onclick = async () => { try { await navigator.clipboard.writeText(url); $('anShareMsg').textContent = 'Copied. Text it to him; he can save it to his home screen.'; } catch (e) { $('anShareMsg').textContent = 'Copy was blocked: press and hold the link to copy it.'; } };
    $('anShareOff').onclick = async () => {
      if (!shareArm) { $('anShareOff').textContent = 'Tap again to turn off'; shareArm = setTimeout(() => { shareArm = null; const b = $('anShareOff'); if (b) b.textContent = 'Turn off link'; }, 3000); return; }
      clearTimeout(shareArm); shareArm = null;
      try { await deps.share.revoke(link.id); renderShare(); } catch (e) { $('anShareMsg').textContent = e.message; }
    };
  }
  function setRange(key) {
    anRangeKey = key;
    if (key === 'all') { $('anFrom').value = ''; $('anTo').value = ''; }
    else { const d = new Date(); $('anTo').value = iso(d); d.setDate(d.getDate() - (+key - 1)); $('anFrom').value = iso(d); }
  }
  function penStats(s) {
    const ps = (s._pitches || []).map(rowToPitch);
    return { ps, k: stats(ps) };
  }
  function renderPitcher() {
    const pl = deps.player(anId) || {};
    const from = $('anFrom').value, to = $('anTo').value;
    const all = deps.sessions().filter(s => s.player_id === anId && s._done !== false);
    const pens = all.filter(s => (!from || s.session_date >= from) && (!to || s.session_date <= to))
      .sort((a, b) => (b.session_date + (b.created_at || b._t || '')).localeCompare(a.session_date + (a.created_at || a._t || '')));
    const ps = pens.flatMap(s => (s._pitches || []).map(rowToPitch));
    const k = stats(ps);
    deps.setHeader(deps.back
      ? { titleHtml: esc(deps.pitcherTitle?.() || 'Pitcher'), metaHtml: '<button class="hbtn" id="hDone">Done</button>', done: deps.back }
      : { titleHtml: esc(deps.pitcherTitle?.() || 'Pitcher'), metaHtml: 'Bullpen' });
    $('anTitle').textContent = pname(pl);
    $('anEdit').classList.toggle('hide', !deps.isStaff());
    $('anSub').textContent = [pl.throws ? pl.throws + 'HP' : '', pl.grad_year ? 'Class of ' + pl.grad_year : '', `${all.length} ${all.length === 1 ? 'pen' : 'pens'} total`].filter(Boolean).join(' · ');
    for (const b of $('anRange').children) b.setAttribute('aria-pressed', b.dataset.r === anRangeKey);
    const anyVelo = ps.some(p => p.velo), anyTarget = ps.some(p => p.t);
    const cells = [[pens.length, pens.length === 1 ? 'Pen' : 'Pens'], [k.n, 'Pitches'], [k.sp + '%', 'Strike %']];
    if (anyVelo) cells.push([k.top, 'Top velo']);
    if (anyTarget) cells.push([k.miss + '"', 'Avg miss'], [k.on, 'On target']);
    $('anStats').innerHTML = cells.map(([b, l]) => `<div><b>${esc(b)}</b>${l}</div>`).join('');
    $('anNote').textContent = anyTarget ? 'On target = landed in the target zone (zone pens) or within 6 in of the spot (spot pens). Miss = inches outside the target.' : '';
    // pitch type filter + plot
    const types = [...new Set(ps.map(p => p.type))];
    if (anF && !types.includes(anF)) anF = null;
    $('anF').innerHTML = ps.length ? ['All', ...types].map(t => `<button data-f="${esc(t)}" style="border-color:${COL[t] || '#888'}">${esc(t)}</button>`).join('') : '';
    $('anF').style.gridTemplateColumns = `repeat(${types.length + 1},minmax(0,1fr))`;
    for (const b of $('anF').children) { const on = (b.dataset.f === 'All' && !anF) || b.dataset.f === anF; b.setAttribute('aria-pressed', on); b.style.background = on ? (COL[b.dataset.f] || 'var(--ink)') : ''; b.style.color = on ? (COL[b.dataset.f] ? '#fff' : 'var(--bg)') : ''; }
    const shown = ps.filter(p => !anF || p.type === anF);
    $('anZone').innerHTML = zoneBase('catcher') + shown.map(p => mark(p, 'catcher', { lines: false, op: .55 })).join('');
    $('anZone').parentElement.classList.toggle('hide', !ps.length);
    // per pitch type table
    const head = ['Type', 'P', 'K%'].concat(anyVelo ? ['Avg', 'Top'] : [], anyTarget ? ['Miss', 'On tgt'] : []);
    const row = (n, list) => { const q = stats(list); return [n, q.n, q.sp + '%'].concat(anyVelo ? [q.av, q.top] : [], anyTarget ? [q.miss && q.miss + '"', q.on] : []); };
    const rows = types.map(t => row(`<span class="dot" style="background:${COL[t] || '#888'}"></span>${esc(t)}`, ps.filter(p => p.type === t)));
    if (ps.length) rows.push(row('<b>Total</b>', ps));
    $('anTab').innerHTML = ps.length ? `<tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>` + rows.map(r => `<tr>${r.map((c, i) => `<td>${i ? esc(c) : c}</td>`).join('')}</tr>`).join('') : '<tr><td class="note">No pens in this date range.</td></tr>';
    // pens list (newest first) -> open the pen's summary, Done comes back here
    $('anPens').innerHTML = pens.length ? pens.map(s => {
      const q = penStats(s).k;
      const bits = [`${q.n} P`, `${q.sp}% K`, q.on ? q.on + ' tgt' : '', q.top ? 'top ' + q.top : ''].filter(Boolean).join(' · ');
      return `<button data-s="${esc(s.id)}"><span>${esc(new Date(s.session_date + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }))}${s.pen_type && s.pen_type !== 'Bullpen' ? ' · ' + esc(s.pen_type) : ''}${s._dirty ? ' <span class="pill wait">not uploaded</span>' : ''}</span><span>${esc(bits)}</span>${s.notes ? `<small class="pnote">${esc(s.notes.split('\n')[0].slice(0, 90))}</small>` : ''}</button>`;
    }).join('') : '<p class="note">No pens in this date range.</p>';
    for (const b of $('anPens').querySelectorAll('button')) b.onclick = () => openSummary(deps.sessions().find(s => s.id === b.dataset.s), { back: () => openPitcher(anId) });
  }
  $('anRange').onclick = e => { const r = e.target.dataset.r; if (!r) return; setRange(r); renderPitcher(); };
  $('anFrom').onchange = $('anTo').onchange = () => { anRangeKey = null; renderPitcher(); };
  $('anF').onclick = e => { const f = e.target.dataset.f; if (!f) return; anF = f === 'All' ? null : f; renderPitcher(); };
  $('anEdit').onclick = () => deps.editPlayer(anId);
  const pitcherPens = () => { const from = $('anFrom').value, to = $('anTo').value; return deps.sessions().filter(s => s.player_id === anId && s._done !== false && (!from || s.session_date >= from) && (!to || s.session_date <= to)); };
  $('anCsv').onclick = () => downloadPens(pitcherPens(), [plainName(deps.player(anId) || {}), $('anFrom').value, $('anTo').value && 'to-' + $('anTo').value], $('anMsg'));
  $('anPrint').onclick = () => { const p = pitcherPens(); if (!p.length) { $('anMsg').textContent = 'No pens in this date range.'; return; } printPens(p); };

  // ---------- Pens: every pen for the staff, by date range and pitcher, with totals
  let pnKey = '7';
  function pnSet(key) {
    pnKey = key;
    if (key === 'all') { $('pnFrom').value = ''; $('pnTo').value = ''; }
    else { const d = new Date(); $('pnTo').value = iso(d); d.setDate(d.getDate() - (+key - 1)); $('pnFrom').value = iso(d); }
  }
  function openPens() {
    COL = colors(); if (pnKey) pnSet(pnKey);
    const ps = (deps.allPlayers ? deps.allPlayers() : deps.players()).slice().sort((a, b) => plainName(a).localeCompare(plainName(b)));
    const was = $('pnWho').value;
    $('pnWho').innerHTML = '<option value="">All pitchers</option>' + ps.map(p => `<option value="${esc(p.id)}">${esc(pname(p))}</option>`).join('');
    if (ps.some(p => p.id === was)) $('pnWho').value = was;
    $('pnMsg').textContent = '';
    deps.show('vPens'); renderPens();
  }
  const pensShown = () => { const from = $('pnFrom').value, to = $('pnTo').value, who = $('pnWho').value;
    return deps.sessions().filter(s => s._done !== false && (!who || s.player_id === who) && (!from || s.session_date >= from) && (!to || s.session_date <= to))
      .sort((a, b) => (b.session_date + (b.created_at || b._t || '')).localeCompare(a.session_date + (a.created_at || a._t || ''))); };
  function renderPens() {
    deps.setHeader({ titleHtml: 'Pens', metaHtml: '<button class="hbtn" id="hDone">Done</button>', done: deps.exit });
    for (const b of $('pnRange').children) b.setAttribute('aria-pressed', b.dataset.r === pnKey);
    const pens = pensShown(), ps = pens.flatMap(s => (s._pitches || []).map(rowToPitch)), k = stats(ps);
    const cells = [[pens.length, pens.length === 1 ? 'Pen' : 'Pens'], [new Set(pens.map(s => s.player_id)).size, 'Pitchers'], [k.n, 'Pitches'], [k.sp + '%', 'Strike %']];
    if (ps.some(p => p.t)) cells.push([k.on, 'On target']);
    $('pnStats').innerHTML = cells.map(([b, l]) => `<div><b>${esc(b)}</b>${l}</div>`).join('');
    $('pnHead').textContent = pens.length ? `Pens (${pens.length})` : 'Pens';
    $('pnList').innerHTML = pens.length ? pens.map(s => {
      const q = penStats(s).k, pl = deps.player(s.player_id) || {};
      const bits = [`${q.n} P`, `${q.sp}% K`, q.on ? q.on + ' tgt' : '', q.top ? 'top ' + q.top : ''].filter(Boolean).join(' · ');
      return `<button data-s="${esc(s.id)}"><span>${esc(pname(pl))}${s._dirty ? ' <span class="pill wait">not uploaded</span>' : ''}</span><span>${esc(fmtDate(s.session_date))}</span><small class="pnote pstat">${esc(bits)}${s.pen_type && s.pen_type !== 'Bullpen' ? ' · ' + esc(s.pen_type) : ''}</small>${s.notes ? `<small class="pnote">${esc(s.notes.split('\n')[0].slice(0, 90))}</small>` : ''}</button>`;
    }).join('') : '<p class="note">No pens in this date range.</p>';
    for (const b of $('pnList').querySelectorAll('button')) b.onclick = () => openSummary(deps.sessions().find(x => x.id === b.dataset.s), { back: () => { deps.show('vPens'); renderPens(); } });
  }
  $('pnRange').onclick = e => { const r = e.target.dataset.r; if (!r) return; pnSet(r); renderPens(); };
  $('pnFrom').onchange = $('pnTo').onchange = () => { pnKey = null; renderPens(); };
  $('pnWho').onchange = () => renderPens();
  $('pnCsv').onclick = () => { const who = $('pnWho').value; downloadPens(pensShown(), [who ? plainName(deps.player(who) || {}) : 'staff', $('pnFrom').value, $('pnTo').value && 'to-' + $('pnTo').value], $('pnMsg')); };
  $('pnPrint').onclick = () => { const p = pensShown(); if (!p.length) { $('pnMsg').textContent = 'No pens in this date range.'; return; } printPens(p); };


  return { startChart, openSummary, openPitcher, openPens, isCharting: () => !!cur };
}
