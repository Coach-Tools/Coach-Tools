// Bullpen app shell: sign-in, team, roster, start/resume pens, history, sync.
// The charting + summary screens live in modules/bullpen and get everything through deps.
import { sb, isOnline, myTeams, createTeam, acceptInvite, createInvite, openInvites, deleteInvite, memberCount, sync, getPlayerLink, createPlayerLink, revokePlayerLink, charterSignIn, charterJoin, charterInfo, setCharterCode, charterDevices, removeMember, isAdmin, adminUsage } from './sync.js';
import { kv, sessions as sessStore, askPersist, persistent } from './store.js';
import { createBullpen } from '../modules/bullpen/charting.js';
import { stats, rowToPitch } from '../modules/bullpen/geometry.js';
import { buildImport } from './importer.js';
import { installCard } from './install.js';
import { applyBrand, applyCachedBrand, cleanBrand, shrinkLogo, onColor, DEFAULT_BRAND } from './brand.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EXTRA = ['#8a5a2b', '#b8487f', '#6b4fa0', '#5c6f7e', '#e0663a', '#3949ab'];
const DEFAULT_TYPES = [['FB', '#d1495b'], ['SL', '#2a7fdb'], ['CB', '#7d55d9'], ['CH', '#e0731b'], ['CT', '#c98f00'], ['SP', '#0e93a0']].map(([code, color]) => ({ code, color }));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pname = p => p ? [p.jersey ? '#' + p.jersey : '', p.first_name, p.last_name].filter(Boolean).join(' ') : 'Unknown pitcher';

const st = { user: null, team: null, role: null, players: [], sessions: new Map(), deletedSessions: [], extraTypes: [] };
let module = null, rosterEdit = false;
const HIST_N = 5;

// ---------------- views + header
const VIEWS = ['vBoot', 'vLogin', 'vTeamNew', 'vHome', 'vRoster', 'vTeam', 'vChart', 'vSum', 'vPitcher', 'vImport', 'vPin', 'vAdmin', 'vPens'];
function show(id) {
  for (const v of VIEWS) $(v)?.classList.toggle('hide', v !== id);
  document.body.classList.toggle('charting', id === 'vChart');
  if (id !== 'vChart' && id !== 'vSum' && id !== 'vPitcher') setHeader({});
  window.scrollTo(0, 0);
}
function setHeader({ titleHtml, metaHtml, onTitle, done } = {}) {
  $('hTitle').innerHTML = titleHtml ?? esc(st.team?.name || 'Bullpen');
  $('hmeta').innerHTML = metaHtml ?? (st.team ? 'Bullpen' : '');
  if (onTitle) $('whoBtn').onclick = onTitle;
  if (done) $('hDone').onclick = done;
}

// ---------------- local persistence helpers
const save = {
  players: list => kv.set('players:' + st.team.id, list),
  team: t => kv.set('team:' + t.id, t),
  session: s => sessStore.put(s),
  removeSession: id => sessStore.del(id),
  deletedSessions: list => kv.set('deleted:' + st.team.id, list),
};

function pitchTypes() {
  let list = st.team?.settings?.pitch_types;
  if (!Array.isArray(list) || !list.length) list = DEFAULT_TYPES;
  list = list.map((t, i) => typeof t === 'string' ? { code: t, color: (DEFAULT_TYPES.find(d => d.code === t) || { color: EXTRA[i % EXTRA.length] }).color } : t);
  const have = new Set(list.map(t => t.code));
  return [...list, ...st.extraTypes.filter(t => !have.has(t.code))];
}
async function addPitchType(code) {
  const all = pitchTypes(); if (all.some(t => t.code === code)) return;
  const color = EXTRA[(all.length - DEFAULT_TYPES.length + EXTRA.length) % EXTRA.length];
  if (st.role === 'owner') {
    st.team.settings = { ...(st.team.settings || {}), pitch_types: [...all.filter(t => !st.extraTypes.some(x => x.code === t.code)), { code, color }] };
    st.team._dirty = true; st.team._rev = (st.team._rev || 0) + 1; await save.team(st.team);
  } else { st.extraTypes.push({ code, color }); await kv.set('types:' + st.team.id, st.extraTypes); }
  scheduleSync(3000);
}

const player = id => st.players.find(p => p.id === id);
// roles: owner + coach = staff (full access); charter = chart pens only (bullpen device)
const isStaff = () => st.role === 'owner' || st.role === 'coach';
const canEditPen = s => isStaff() || !s.charted_by || s.charted_by === st.user?.id;
const canDeletePen = () => isStaff();
const activePlayers = () => st.players.filter(p => p.active !== false).sort((a, b) => (parseInt(a.jersey) || 999) - (parseInt(b.jersey) || 999) || String(a.last_name).localeCompare(String(b.last_name)));

async function saveSession(s) {
  s._rev = (s._rev || 0) + 1; s._dirty = true;
  st.sessions.set(s.id, s); await sessStore.put(s); scheduleSync(s._done ? 300 : 4000);
}
async function removeSession(s) {
  st.sessions.delete(s.id); await sessStore.del(s.id);
  if (s._synced) { st.deletedSessions.push(s.id); await save.deletedSessions(st.deletedSessions); }
  scheduleSync(1000);
}

// ---------------- sync status + scheduling
let syncing = false, again = false, syncTimer = null, lastOk = null, lastErr = null;
const waiting = () => [...st.sessions.values()].filter(s => s._dirty).length + st.players.filter(p => p._dirty).length + st.deletedSessions.length + (st.team?._dirty ? 1 : 0);
function renderSync(state) {
  const n = waiting(), line = $('syncLine'), pens = [...st.sessions.values()].filter(s => s._dirty).length;
  let cls = 'ok', text;
  if (state === 'busy') { cls = 'wait'; text = 'Uploading…'; }
  else if (!isOnline()) { cls = 'off'; text = n ? `Offline · ${pens ? pens + (pens === 1 ? ' pen' : ' pens') : n + ' change' + (n === 1 ? '' : 's')} saved on this device, will upload when online` : 'Offline · everything is already uploaded'; }
  else if (lastErr) { cls = 'wait'; text = `Couldn't upload yet (${lastErr}). Will retry.`; }
  else if (n) { cls = 'wait'; text = pens ? `${pens} ${pens === 1 ? 'pen' : 'pens'} waiting to upload` : `${n} change${n === 1 ? '' : 's'} waiting to upload`; }
  else text = 'All synced' + (lastOk ? ' · ' + lastOk.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
  line.className = 'sync ' + cls; $('syncText').textContent = text;
  $('syncNow').classList.toggle('hide', !isOnline() || state === 'busy');
}
function scheduleSync(ms = 0) { clearTimeout(syncTimer); syncTimer = setTimeout(runSync, ms); }
async function runSync() {
  if (!st.team || !st.user) return;
  if (syncing) { again = true; return; }
  if (!isOnline()) { renderSync(); return; }
  syncing = true; renderSync('busy');
  try {
    const r = await sync(st, save);
    if (r.signedOut) { lastErr = 'signed out, sign in again'; }
    else if (!r.offline) { lastOk = new Date(); lastErr = null; }
  } catch (e) {
    console.error('sync', e); lastErr = (e && (e.message || e.error_description)) || 'network problem';
  } finally {
    syncing = false; renderSync();
    if (st.team && !lookDirty) applyBrand(st.team.settings?.brand);
    // refresh lists only: never reset a form the coach is filling in
    if (!$('vHome').classList.contains('hide')) refreshHome();
    if (!$('vRoster').classList.contains('hide')) renderPlayerList();
    if (again) { again = false; scheduleSync(500); }
    else if (lastErr) scheduleSync(30000);
  }
}
window.addEventListener('online', () => { renderSync(); scheduleSync(500); });
window.addEventListener('offline', () => renderSync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(500); });
setInterval(() => { if (document.visibilityState === 'visible' && waiting()) scheduleSync(0); }, 60000);
$('syncNow').onclick = () => { lastErr = null; scheduleSync(0); };

// ---------------- sign in
let signUpMode = false, recoveryMode = false;
function renderLogin(msg = '') {
  installCard($('instLogin'), { ...INST_APP, text: 'Add Bullpen to your {device}\'s Home Screen first, then sign in there.', after: 'Then open Bullpen from the Home Screen and sign in there; the Home Screen app keeps its own sign-in.' });
  $('lHead').textContent = recoveryMode ? 'Set a new password' : signUpMode ? 'Create a coach account' : 'Coach sign in';
  $('lGo').textContent = recoveryMode ? 'Save new password' : signUpMode ? 'Create account' : 'Sign in';
  $('lSwap').textContent = signUpMode ? 'Already have an account? Sign in' : 'New coach? Create an account';
  $('lEmail').parentElement.querySelector('label[for=lEmail]').classList.toggle('hide', recoveryMode);
  $('lEmail').classList.toggle('hide', recoveryMode);
  $('lSwap').classList.toggle('hide', recoveryMode); $('lReset').classList.toggle('hide', recoveryMode || signUpMode);
  $('lPass').autocomplete = signUpMode || recoveryMode ? 'new-password' : 'current-password';
  $('lErr').textContent = msg;
  $('lNote').textContent = !isOnline() ? 'You are offline. Connect to WiFi to sign in the first time on this device.' : 'Only coaches sign in. Your team\'s data is private to your team.';
  show('vLogin');
}
$('lSwap').onclick = () => { signUpMode = !signUpMode; renderLogin(); };
$('lReset').onclick = async () => {
  const email = $('lEmail').value.trim(); if (!email) { $('lErr').textContent = 'Type your email first, then tap Forgot password.'; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
  $('lErr').textContent = error ? error.message : 'Check your email for a link to set a new password.';
};
$('lForm').onsubmit = async e => {
  e.preventDefault();
  const email = $('lEmail').value.trim(), password = $('lPass').value;
  if (!isOnline()) { $('lErr').textContent = 'You are offline. Connect to WiFi to sign in.'; return; }
  if (password.length < 8) { $('lErr').textContent = 'Password needs at least 8 characters.'; return; }
  $('lGo').disabled = true; $('lErr').textContent = '';
  try {
    if (recoveryMode) {
      const { error } = await sb.auth.updateUser({ password }); if (error) throw error;
      recoveryMode = false; history.replaceState(null, '', location.pathname); await afterSignIn();
    } else if (signUpMode) {
      if (!email) throw new Error('Enter your email.');
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname + location.search } });
      if (error) throw error;
      if (!data.session) { signUpMode = false; renderLogin(); $('lErr').textContent = 'Almost done: open the confirmation email we just sent, then sign in here.'; }
      else await afterSignIn();
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error;
      await afterSignIn();
    }
  } catch (err) { $('lErr').textContent = err.message || String(err); }
  finally { $('lGo').disabled = false; }
};
// ---------------- charting device: team charting code (no email account)
function deviceKind() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  return 'Computer';
}
function renderPin(msg = '') {
  installCard($('instPin'), { ...INST_APP, sticky: true, text: 'First add Bullpen to this {device}\'s Home Screen, then enter the code there.',
    after: 'Then open Bullpen from the Home Screen and enter the charting code there; the Home Screen app keeps its own sign-in.' });
  $('kCode').value = localStorage.getItem('bullpen-chartcode') || $('kCode').value;
  $('kErr').textContent = msg; show('vPin');
  $('kCode').focus?.();
}
$('lChart').onclick = () => renderPin();
$('kBack').onclick = async () => {
  const { data } = await sb.auth.getSession();
  if (data.session?.user?.is_anonymous) { try { await sb.auth.signOut(); } catch (e) { /* offline */ } await kv.del('user'); }
  st.user = null; renderLogin();
};
$('kForm').onsubmit = async e => {
  e.preventDefault();
  const typed = $('kCode').value.trim(), code = typed.replace(/[^A-Za-z0-9]/g, '');
  if (code.length < 4) { $('kErr').textContent = 'Enter your team\'s charting code from your coach.'; return; }
  if (!isOnline()) { $('kErr').textContent = 'Connect to WiFi to set up this device. After that it works offline.'; return; }
  $('kGo').disabled = true; $('kErr').textContent = '';
  try {
    try { await charterSignIn(); }
    catch (err) { throw new Error(/anonymous/i.test(err.message || '') ? 'Charting devices aren\'t turned on for this app yet. Ask the coach who runs it.' : (err.message || String(err))); }
    const r = await charterJoin(typed, $('kName').value.trim() || deviceKind());
    if (!r?.ok) {
      $('kErr').textContent = r?.error === 'bad_code' ? 'That code doesn\'t match a team. Check it with your coach.'
        : r?.error === 'locked' ? `Too many wrong codes. Try again in ${r.minutes} ${r.minutes === 1 ? 'minute' : 'minutes'}.`
        : 'That didn\'t work. Try again.';
      return;
    }
    localStorage.setItem('bullpen-chartcode', typed);
    await kv.set('teamId', r.team_id);
    await afterSignIn();
  } catch (err) { $('kErr').textContent = err.message || String(err); }
  finally { $('kGo').disabled = false; }
};

sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') { recoveryMode = true; renderLogin('Choose a new password.'); }
});
for (const b of document.querySelectorAll('[data-signout]')) b.onclick = signOut;
let outArm = null;
async function signOut(e) {
  const n = waiting(), btn = e.currentTarget;
  if (n && !outArm) {
    btn.textContent = `${n} not uploaded yet. Tap again to sign out anyway`;
    outArm = setTimeout(() => { outArm = null; btn.textContent = 'Sign out'; }, 4000); return;
  }
  clearTimeout(outArm); outArm = null; btn.textContent = 'Sign out';
  if (st.user?.anon && st.team && isOnline()) { try { await removeMember(st.team.id, st.user.id); } catch (err) { /* owner can remove it later */ } }
  try { await sb.auth.signOut(); } catch (err) { /* offline: local sign-out still happens */ }
  await kv.del('user'); st.user = null; st.team = null; module = null; renderLogin();
}

// ---------------- team
async function afterSignIn() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return renderLogin();
  st.user = { id: session.user.id, email: session.user.email || null, anon: !!session.user.is_anonymous }; await kv.set('user', st.user);
  const token = (await kv.get('pendingInvite'));
  if (token) {
    try { const teamId = await acceptInvite(token); await kv.set('teamId', teamId); }
    catch (e) { alertNote(`That invite didn't work: ${e.message}. Ask the coach for a new link, and make sure you signed up with the email it was sent to.`); }
    await kv.del('pendingInvite');
  }
  await loadTeam(true);
}
let note = '';
const alertNote = m => { note = m; };

async function loadTeam(online) {
  let teamId = await kv.get('teamId'), role = null, team = null;
  if (online && isOnline()) {
    try {
      const rows = await myTeams(st.user.id);
      if (!rows.length && st.user.anon) { // a charting device that was removed (or never finished joining)
        await kv.del('teamId'); return renderPin(teamId ? 'This device was removed from the team. Enter the charting code to set it up again.' : '');
      }
      if (!rows.length) { showTeamNew(); if (note) { $('tErr').textContent = note; note = ''; } return; }
      const row = rows.find(r => r.team_id === teamId) || rows[0];
      teamId = row.team_id; role = row.role; team = { ...row.teams };
      const local = await kv.get('team:' + teamId);
      if (local?._dirty) team = local;
      team._role = role; await kv.set('teamId', teamId); await kv.set('team:' + teamId, team);
    } catch (e) { console.warn('team load failed, using device copy', e); }
  }
  if (!team && teamId) { team = await kv.get('team:' + teamId); role = team?._role; }
  if (!team) { if (!isOnline()) { renderLogin('Connect to WiFi once to load your team on this device.'); return; } if (st.user.anon) return renderPin(); showTeamNew(); return; }
  st.team = team; st.role = role || team._role;
  applyBrand(team.settings?.brand);
  st.players = (await kv.get('players:' + teamId)) || [];
  st.deletedSessions = (await kv.get('deleted:' + teamId)) || [];
  st.extraTypes = (await kv.get('types:' + teamId)) || [];
  st.sessions = new Map((await sessStore.forTeam(teamId)).map(s => [s.id, s]));
  mountModule();
  const open = [...st.sessions.values()].find(s => !s._done);
  if (open && player(open.player_id)) module.startChart(open); else renderHome();
  if (note) { $('syncText').textContent = note; note = ''; }
  scheduleSync(0);
}
$('tForm').onsubmit = async e => {
  e.preventDefault(); const name = $('tName').value.trim();
  if (!name) { $('tErr').textContent = 'Enter a team name.'; return; }
  if (!isOnline()) { $('tErr').textContent = 'Connect to WiFi to create the team.'; return; }
  try { const id = await createTeam(name, $('tSchool').value.trim()); await kv.set('teamId', id); await loadTeam(true); }
  catch (err) { $('tErr').textContent = err.message; }
};

function mountModule() {
  if (module) return;
  module = createBullpen({
    root: $('main'), show, setHeader, player, players: activePlayers, pitchTypes, addPitchType,
    save: saveSession, remove: removeSession, exit: renderHome, canEdit: canEditPen, canDelete: canDeletePen,
    sessions: () => [...st.sessions.values()], isStaff,
    editPlayer: id => { editing = id; renderRoster(); $('rEditCard').scrollIntoView?.({ block: 'start' }); }, back: () => { editing = null; renderRoster(); },
    allPlayers: () => st.players, teamInfo: () => ({ name: st.team?.name, logo: st.team?.settings?.brand?.logo || null }),
    share: {
      get: pid => getPlayerLink(pid),
      create: pid => createPlayerLink(st.team.id, pid),
      revoke: id => revokePlayerLink(id),
      url: token => `${location.origin}/player.html?p=${token}`,
    },
  });
}

// ---------------- home
let view = 'catcher', tmode = 'zone';
async function defaults() {
  const d = (await kv.get('defaults:' + st.team.id)) || {};
  const t = st.team.settings || {};
  return {
    intended_enabled: d.intended_enabled ?? t.intended_enabled ?? true, target_mode: d.target_mode ?? t.target_mode ?? 'zone',
    velo_enabled: d.velo_enabled ?? t.velo_enabled ?? true, chart_view: d.chart_view ?? t.chart_view ?? 'catcher',
  };
}
const INST_APP = { title: 'Bullpen, one tap away', text: 'Bullpen works best as an app on your {device}.',
  blurb: 'A few seconds, no App Store. Once it\'s on your Home Screen, Bullpen opens like any other app and works without WiFi in the bullpen.',
  after: 'The first time you open the Home Screen icon, sign in once more there.' };
async function renderHome() {
  show('vHome');
  installCard($('instHome'), INST_APP);
  refreshHome();
  const d = await defaults();
  $('oT').checked = d.intended_enabled; $('oV').checked = d.velo_enabled; view = d.chart_view; tmode = d.target_mode; setSeg();
  $('oDRow').classList.toggle('hide', st.role !== 'owner'); $('oD').checked = false;
  $('toRoster2').classList.toggle('hide', !isStaff());
  $('noPlayersMsg').textContent = isStaff() ? 'Add your pitchers to the roster first.' : 'No pitchers yet. Ask a coach to add them to the roster.';
  $('toTeam').textContent = isStaff() ? 'Team & coaches' : 'Team & sign out';
}
function refreshHome() {
  renderSync(syncing ? 'busy' : undefined);
  const ps = activePlayers();
  $('noPlayers').classList.toggle('hide', ps.length > 0); $('startForm').classList.toggle('hide', !ps.length);
  const keep = $('pSel').value;
  $('pSel').innerHTML = ps.map(p => `<option value="${esc(p.id)}">${esc(pname(p))} (${esc(p.throws || '?')}HP${p.grad_year ? ', ' + esc(p.grad_year) : ''})</option>`).join('');
  if (ps.some(p => p.id === keep)) $('pSel').value = keep;
  startLabel();
  const open = [...st.sessions.values()].find(s => !s._done);
  $('resumeCard').classList.toggle('hide', !open);
  if (open) {
    $('resumeCard').innerHTML = `<h2>Pen in progress</h2><p style="margin:0 0 10px">${esc(pname(player(open.player_id)))}, ${(open._pitches || []).length} pitches</p><button class="go" id="resume">Resume</button>`;
    $('resume').onclick = () => module.startChart(open);
  }
  const done = [...st.sessions.values()].filter(s => s._done)
    .sort((a, b) => (b.session_date + (b.created_at || b._t || '')).localeCompare(a.session_date + (a.created_at || a._t || '')));
  $('hist').innerHTML = done.length ? done.slice(0, HIST_N).map(s => {
    const k = stats((s._pitches || []).map(rowToPitch));
    return `<button data-s="${esc(s.id)}"><span>${esc(new Date(s.session_date + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' }))} · ${esc(pname(player(s.player_id)))}${s.pen_type && s.pen_type !== 'Bullpen' ? ' · ' + esc(s.pen_type) : ''}</span><span>${s._dirty ? '<span class="pill wait">not uploaded</span> ' : ''}${k.n} P · ${k.sp}% K</span></button>`;
  }).join('') : '<p class="note">No pens yet.</p>';
  $('histMore').classList.toggle('hide', !done.length);
  for (const b of $('hist').querySelectorAll('button')) b.onclick = () => module.openSummary(st.sessions.get(b.dataset.s));
}
$('histMore').onclick = () => module.openPens();
$('toPens').onclick = () => module.openPens();
function startLabel() { const p = player($('pSel').value); $('start').textContent = p ? `Start pen: ${pname(p)}` : 'Start pen'; }
$('pSel').onchange = startLabel;
function setSeg() {
  for (const b of $('oView').children) b.setAttribute('aria-pressed', b.dataset.v === view);
  for (const b of $('oTm').children) b.setAttribute('aria-pressed', b.dataset.m === tmode);
  $('tmRow').classList.toggle('hide', !$('oT').checked);
}
$('oTm').onclick = e => { if (e.target.dataset.m) { tmode = e.target.dataset.m; setSeg(); } };
$('oView').onclick = e => { if (e.target.dataset.v) { view = e.target.dataset.v; setSeg(); } };
$('oT').onchange = setSeg; $('oV').onchange = setSeg;
$('start').onclick = async () => {
  const pid = $('pSel').value; if (!player(pid)) return;
  const o = { intended_enabled: $('oT').checked, target_mode: tmode, velo_enabled: $('oV').checked, chart_view: view };
  await kv.set('defaults:' + st.team.id, o);
  if ($('oD').checked && st.role === 'owner') {
    st.team.settings = { ...(st.team.settings || {}), ...o }; st.team._dirty = true; st.team._rev = (st.team._rev || 0) + 1; await save.team(st.team);
  }
  const s = {
    id: crypto.randomUUID(), team_id: st.team.id, player_id: pid, session_date: today(), pen_type: $('penType').value,
    velo_enabled: o.velo_enabled, intended_enabled: o.intended_enabled, target_mode: o.target_mode, velo_source: null, notes: null,
    _pitches: [], _deleted: [], _done: false, _view: view, _t: new Date().toISOString(),
  };
  await saveSession(s); module.startChart(s);
};
for (const b of document.querySelectorAll('[data-home]')) b.onclick = renderHome;
$('toRoster').onclick = () => { editing = null; rosterEdit = false; renderRoster(); };
$('toRoster2').onclick = () => { if (isStaff()) { editing = null; rosterEdit = true; renderRoster(); } };
$('rEdit').onclick = () => { rosterEdit = !rosterEdit; if (!rosterEdit) editing = null; renderRoster(); };
$('rDone').onclick = () => { rosterEdit = false; editing = null; renderRoster(); };
$('toTeam').onclick = renderTeam;

// ---------------- roster
let editing = null;
function renderRoster() {
  show('vRoster'); renderPlayerList(); fillForm();
  // the list is the point of this screen; adding/editing players is behind Edit roster (coaches only)
  const open = isStaff() && (rosterEdit || !!editing || !st.players.length);
  $('rEditCard').classList.toggle('hide', !open);
  $('rEdit').classList.toggle('hide', !isStaff()); $('rEdit').textContent = open ? 'Done' : 'Edit roster';
}
function renderPlayerList() {
  const all = st.players.slice().sort((a, b) => (b.active !== false) - (a.active !== false) || (parseInt(a.jersey) || 999) - (parseInt(b.jersey) || 999));
  const pensOf = id => [...st.sessions.values()].filter(s => s.player_id === id && s._done !== false);
  const penCount = id => pensOf(id).length;
  const lastPen = id => { const d = pensOf(id).map(s => s.session_date).sort().pop(); return d ? ' · last ' + new Date(d + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' }) : ''; };
  $('plist').innerHTML = all.length ? all.map(p => { const n = penCount(p.id); return `<button data-p="${esc(p.id)}" class="${p.active === false ? 'inactive' : ''}"><span>${esc(pname(p))}</span><span>${esc(p.throws || '?')}HP · ${n} ${n === 1 ? 'pen' : 'pens'}${lastPen(p.id)}${p.active === false ? ' · inactive' : ''}${p._dirty ? ' <span class="pill wait">not uploaded</span>' : ''} ›</span></button>`; }).join('') : (isStaff() ? '<p class="note">No pitchers yet. Add them below.</p>' : '<p class="note">No pitchers yet.</p>');
  // tap a pitcher: his page with every pen and totals (Edit pitcher is on that page)
  for (const b of $('plist').querySelectorAll('button')) b.onclick = () => module.openPitcher(b.dataset.p);
}
function fillForm() {
  const p = editing ? player(editing) : null;
  $('pfHead').textContent = p ? 'Edit pitcher' : 'Add a pitcher'; $('pSave').textContent = p ? 'Save changes' : 'Add to roster';
  $('pCancel').classList.toggle('hide', !p); $('pActiveRow').classList.toggle('hide', !p);
  $('pFirst').value = p?.first_name || ''; $('pLast').value = p?.last_name || ''; $('pNum').value = p?.jersey || '';
  $('pThrows').value = p?.throws || 'R'; $('pGrad').value = p?.grad_year || ''; $('pActive').checked = p ? p.active !== false : true; $('pErr').textContent = '';
}
$('pCancel').onclick = () => { editing = null; fillForm(); };
$('pForm').onsubmit = async e => {
  e.preventDefault();
  const first = $('pFirst').value.trim(), grad = $('pGrad').value.trim();
  if (!first) { $('pErr').textContent = 'First name is required.'; return; }
  if (grad && !/^20\d\d$/.test(grad)) { $('pErr').textContent = 'Grad year should look like 2027.'; return; }
  const fields = { first_name: first, last_name: $('pLast').value.trim() || null, jersey: $('pNum').value.trim() || null, throws: $('pThrows').value, grad_year: grad ? +grad : null, active: $('pActive').checked };
  let p = editing ? player(editing) : null;
  if (p) Object.assign(p, fields); else { p = { id: crypto.randomUUID(), team_id: st.team.id, ...fields, active: true }; st.players.push(p); }
  p._dirty = true; p._rev = (p._rev || 0) + 1;
  editing = null; renderRoster(); await save.players(st.players); scheduleSync(1000);
};

// ---------------- bulk import (paste from a spreadsheet or a CSV file)
let imRows = [], imTimer = 0;
const imTemplate = 'First,Last,#,Throws,Grad year\n';
$('imTemplate').href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(imTemplate);
$('toImport').onclick = () => {
  if (!isStaff()) return;
  $('imText').value = ''; $('imFile').value = ''; $('imFileName').textContent = ''; $('imErr').textContent = '';
  $('imYear').innerHTML = ''; $('imLevel').innerHTML = ''; renderImport(); show('vImport');
};
$('imBack').onclick = () => { editing = null; renderRoster(); };
$('imText').oninput = () => { clearTimeout(imTimer); imTimer = setTimeout(() => { $('imYear').innerHTML = ''; $('imLevel').innerHTML = ''; renderImport(); }, 250); };
$('imFile').onchange = async () => {
  const f = $('imFile').files[0]; if (!f) return;
  if (f.size > 2e6) { $('imFileName').textContent = 'That file is too big for a roster.'; return; }
  if (/\.xlsx?$/i.test(f.name)) { $('imFileName').textContent = 'Excel files: use File › Save As › CSV, or copy the rows and paste them above.'; return; }
  $('imText').value = await f.text(); $('imFileName').textContent = f.name;
  $('imYear').innerHTML = ''; $('imLevel').innerHTML = ''; renderImport();
};
$('imYear').onchange = $('imLevel').onchange = $('imPitch').onchange = () => renderImport();
function renderImport() {
  const text = $('imText').value;
  const firstPass = !$('imYear').options.length && !$('imLevel').options.length;
  const year = $('imYear').value, level = $('imLevel').value;
  const res = buildImport(text, { year: firstPass ? undefined : year, level: level || undefined, pitchersOnly: $('imPitch').checked, roster: st.players });
  // season + team pickers only appear for multi-season / multi-team files; newest season picked by default
  if (firstPass) {
    $('imYear').innerHTML = res.years.length ? ['<option value="">All seasons</option>', ...res.years.map(y => `<option>${esc(y)}</option>`)].join('') : '';
    $('imLevel').innerHTML = res.levels.length ? ['<option value="">All teams</option>', ...res.levels.map(l => `<option>${esc(l)}</option>`)].join('') : '';
    if (res.years.length > 1) { $('imYear').value = res.years[0]; return renderImport(); }
  }
  $('imYearBox').classList.toggle('hide', res.years.length < 2);
  $('imLevelBox').classList.toggle('hide', res.levels.length < 2);
  $('imPitchRow').classList.toggle('hide', !res.hasPos);
  $('imOpts').classList.toggle('hide', res.years.length < 2 && res.levels.length < 2 && !res.hasPos);
  imRows = res.rows.map(r => ({ ...r, on: r.status === 'add' }));
  $('imPrev').classList.toggle('hide', !text.trim());
  drawImportRows();
}
function drawImportRows() {
  const n = imRows.filter(r => r.on).length, dupes = imRows.filter(r => r.status === 'dupe').length;
  $('imCount').textContent = imRows.length ? `${n} to add` + (dupes ? ` · ${dupes} already on your roster` : '') : 'No players found';
  $('imRows').innerHTML = imRows.length ? imRows.map((r, i) => {
    const can = r.status === 'add';
    return `<tr class="${r.on ? '' : 'off'}"><td><input type="checkbox" data-i="${i}" ${r.on ? 'checked' : ''} ${can ? '' : 'disabled'} aria-label="Add ${esc(r.first)} ${esc(r.last)}"></td>
      <td class="nm">${esc(r.first || '—')} ${esc(r.last)}${r.note ? `<small class="st${r.status === 'error' ? ' bad' : ''}">${esc(r.note)}</small>` : ''}</td><td>${esc(r.jersey)}</td>
      <td>${can ? `<button type="button" class="hand${r.throwsKnown ? '' : ' check'}" data-h="${i}" aria-label="Throws ${r.throws}, tap to switch">${r.throws}</button>` : esc(r.throwsKnown ? r.throws : '')}</td>
      <td>${esc(r.grad ?? '')}</td></tr>`;
  }).join('') : '<tr><td colspan="5" class="note">Nothing to import yet. Check that the first row has column names like First, Last, #.</td></tr>';
  for (const b of $('imRows').querySelectorAll('input[data-i]')) b.onchange = () => { imRows[b.dataset.i].on = b.checked; drawImportRows(); };
  for (const b of $('imRows').querySelectorAll('button[data-h]')) b.onclick = () => { const r = imRows[b.dataset.h]; r.throws = r.throws === 'R' ? 'L' : 'R'; r.throwsKnown = true; r.note = r.note.replace(/Throws not given — check it( · )?/, ''); drawImportRows(); };
  $('imGo').disabled = !n; $('imGo').textContent = n ? `Add ${n} ${n === 1 ? 'player' : 'players'}` : 'Add players';
}
$('imGo').onclick = async () => {
  const add = imRows.filter(r => r.on && r.status === 'add');
  if (!add.length) return;
  for (const r of add) st.players.push({ id: crypto.randomUUID(), team_id: st.team.id, first_name: r.first, last_name: r.last || null, jersey: r.jersey || null, throws: r.throws, grad_year: r.grad, active: true, _dirty: true, _rev: 1 });
  imRows = []; editing = null; renderRoster();
  $('pErr').textContent = ''; flashRoster(`Added ${add.length} ${add.length === 1 ? 'player' : 'players'}.`);
  await save.players(st.players); scheduleSync(300);
};
function flashRoster(msg) {
  let el = $('rosterMsg');
  if (!el) { el = document.createElement('p'); el.id = 'rosterMsg'; el.className = 'okmsg'; el.setAttribute('role', 'status'); $('plist').before(el); }
  el.textContent = msg; clearTimeout(flashRoster.t); flashRoster.t = setTimeout(() => el.remove(), 6000);
}

// ---------------- team + invites
async function renderTeam() {
  show('vTeam');
  $('tmName').textContent = st.team.name;
  const roleText = { owner: 'Owner', coach: 'Coach', charter: 'Charting device' }[st.role] || '';
  $('tmInfo').textContent = [st.team.school, roleText].filter(Boolean).join(' · ');
  $('devVal').textContent = st.user?.anon ? 'Charting device' : (st.user?.email || '');
  $('inviteCard').classList.toggle('hide', st.role !== 'owner');
  $('devChartNote').classList.toggle('hide', !st.user?.anon);
  $('adminCard').classList.add('hide');
  if (!st.user?.anon && isOnline()) isAdmin().then(ok => $('adminCard').classList.toggle('hide', !ok)).catch(() => {});
  renderLook();
  renderPinCard();
  $('devInfo').innerHTML = `Pens save on this device first and upload when it's online. ${persistent() ? '' : '<b>This browser is not keeping data between visits; use a normal (not private) window.</b> '}` +
    `On an iPad, install it: Safari → Share → <b>Add to Home Screen</b>. Open it once on WiFi before going offline.`;
  if (st.role === 'owner' && isOnline()) {
    try {
      const n = await memberCount(st.team.id);
      $('iVal').textContent = `${n} on the team`;
      renderInvites(await openInvites(st.team.id));
    } catch (e) { $('iList').innerHTML = ''; }
  } else $('iList').innerHTML = st.role === 'owner' ? '<p class="note">Connect to the internet to manage invites.</p>' : '';
}
const inviteLink = token => `${location.origin}/?invite=${token}`;
function renderInvites(list) {
  $('iList').innerHTML = list.length ? '<div class="sub">Waiting to join</div><div class="devs">' + list.map(i => `<div><span>${esc(i.email)}<small class="invite">${esc(inviteLink(i.token))}</small></span><span class="rowbtns"><button class="sm" data-copy="${esc(i.token)}">Copy link</button><button class="sm" data-del="${esc(i.id)}">Cancel</button></span></div>`).join('') + '</div>' : '';
  for (const b of $('iList').querySelectorAll('[data-copy]')) b.onclick = async () => { try { await navigator.clipboard.writeText(inviteLink(b.dataset.copy)); b.textContent = 'Copied'; } catch (e) { b.textContent = 'Copy blocked: select the link'; } };
  for (const b of $('iList').querySelectorAll('[data-del]')) b.onclick = async () => { await deleteInvite(b.dataset.del); renderTeam(); };
}
$('iForm').onsubmit = async e => {
  e.preventDefault(); const email = $('iEmail').value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) { $('iErr').textContent = 'Enter their email.'; return; }
  if (!isOnline()) { $('iErr').textContent = 'Connect to the internet to create an invite.'; return; }
  try { await createInvite(st.team.id, email, 'coach'); $('iEmail').value = ''; $('iErr').textContent = ''; renderTeam(); }
  catch (err) { $('iErr').textContent = err.message; }
};

// charting code + devices (staff see the code; the owner sets it and removes devices)
async function renderPinCard() {
  const owner = st.role === 'owner';
  $('pinCard').classList.toggle('hide', !isStaff());
  if (!isStaff()) return;
  $('pinForm').classList.add('hide'); $('pinErr').textContent = ''; $('pinDevs').innerHTML = '';
  if (!isOnline()) { $('pinInfo').innerHTML = '<p class="note">Connect to the internet to see the charting code and devices.</p>'; return; }
  let info, devs = [];
  try { [info, devs] = await Promise.all([charterInfo(st.team.id), charterDevices(st.team.id)]); }
  catch (e) { $('pinInfo').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const on = info?.enabled && info?.code;
  $('pinVal').textContent = on ? info.code : 'Off';
  $('pinInfo').innerHTML = on
    ? `<p class="coderow">Code: <b id="pinCode">${esc(info.code)}</b>${owner ? ' <button class="linkbtn" type="button" id="pinOff">Turn off</button>' : ''}</p>`
    : `<p class="note"><b>Off.</b> ${owner ? 'Pick a code your players will remember, like your team name and year.' : 'The team owner can turn this on.'}</p>`;
  if (owner) {
    $('pinForm').classList.remove('hide');
    $('pinLabel').textContent = on ? 'Change the code' : 'Choose a charting code';
    $('pinNew').placeholder = on ? 'New code' : 'e.g. Parkview27';
    if (!on && !$('pinNew').value) $('pinNew').value = (st.team.name.split(/\s+/)[0] || '') + String(new Date().getFullYear() + (new Date().getMonth() >= 6 ? 1 : 0)).slice(2);
    if ($('pinOff')) $('pinOff').onclick = async e => {
      const b = e.currentTarget;
      if (!b.dataset.arm) { b.dataset.arm = 1; b.textContent = 'Tap again to turn off (set-up devices stay until removed)'; return; }
      try { await setCharterCode(st.team.id, null); renderPinCard(); } catch (err) { $('pinErr').textContent = err.message; }
    };
  }
  $('pinDevs').innerHTML = devs.length ? '<div class="sub">Set up on</div><div class="devs">' + devs.map(d => `<div><span>${esc(d.label || 'Charting device')}<small>since ${esc(new Date(d.joined_at).toLocaleDateString())}</small></span>${owner ? `<button class="sm" type="button" data-rm="${esc(d.user_id)}">Remove</button>` : ''}</div>`).join('') + '</div>'
    : (on ? '<p class="note" style="margin-bottom:0">No devices set up yet.</p>' : '');
  for (const b of $('pinDevs').querySelectorAll('[data-rm]')) b.onclick = async () => {
    if (!b.dataset.arm) { b.dataset.arm = 1; b.textContent = 'Tap to confirm'; return; }
    try { await removeMember(st.team.id, b.dataset.rm); renderPinCard(); } catch (err) { $('pinErr').textContent = err.message; }
  };
}
$('pinForm').onsubmit = async e => {
  e.preventDefault(); const code = $('pinNew').value.trim();
  if (!/^[A-Za-z0-9]{4,30}$/.test(code.replace(/[^A-Za-z0-9]/g, ''))) { $('pinErr').textContent = 'Use 4 to 30 letters and numbers.'; return; }
  try { await setCharterCode(st.team.id, code); $('pinNew').value = ''; await renderPinCard(); }
  catch (err) { $('pinErr').textContent = err.message; }
};

// ---------------- app usage (app admin only; the database refuses everyone else)
const ago = iso => {
  if (!iso) return 'never';
  const d = Math.floor((Date.now() - new Date(iso)) / 864e5);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString();
};
async function renderAdmin() {
  show('vAdmin'); $('adBack').textContent = st.team ? '‹ Team & coaches' : '‹ Back';
  $('adList').innerHTML = '<p class="note" style="padding:0 4px">Loading…</p>';
  if (!isOnline()) { $('adList').innerHTML = '<p class="note" style="padding:0 4px">Connect to the internet to see usage.</p>'; return; }
  let rows;
  try { rows = await adminUsage(); } catch (e) { $('adList').innerHTML = `<p class="err" style="padding:0 4px">${esc(e.message)}</p>`; return; }
  const week = r => +r.pens_7d > 0;
  const real = rows.filter(r => !r.admin_team);   // your own demo team stays out of the totals
  const sum = k => real.reduce((n, r) => n + (+r[k] || 0), 0);
  $('adAsOf').textContent = 'As of ' + new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  $('adTotals').innerHTML = [[real.length, 'Teams'], [real.filter(week).length, 'Charting this week'], [sum('pens_7d'), 'Pens this week'], [sum('pens'), 'Pens total'], [sum('coaches'), 'Coaches'], [sum('devices'), 'Devices']]
    .map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
  $('adList').innerHTML = rows.map(r => {
    const status = r.admin_team ? '<span class="pill">Your demo team</span>' : week(r) ? '<span class="pill ok">Charting</span>' : +r.pens > 0 ? '<span class="pill wait">Quiet this week</span>' : +r.pitchers > 0 ? '<span class="pill">Set up, no pens yet</span>' : '<span class="pill">Just signed up</span>';
    return `<div class="card adteam"><div class="adhead"><div><h2>${esc(r.name)}</h2><p class="note">${esc([r.school, 'signed up ' + new Date(r.created_at).toLocaleDateString(), 'active ' + ago(r.last_active)].filter(Boolean).join(' · '))}</p></div>${status}</div>
      <div class="stats adstats">${[[r.pens_7d, 'Pens 7 days'], [r.pens_30d, 'Pens 30 days'], [r.pens, 'Pens total'], [r.pitches, 'Pitches'], [r.pitchers, 'Pitchers'], [r.coaches, 'Coaches'], [r.devices, 'Devices']].map(([v, l]) => `<div><b>${+v || 0}</b><span>${l}</span></div>`).join('')}</div>
      ${r.owner_email ? `<p class="note" style="margin:8px 0 0">Owner: <a href="mailto:${esc(r.owner_email)}">${esc(r.owner_email)}</a>${r.last_pen ? ' · last pen ' + ago(r.last_pen) : ''}</p>` : ''}</div>`;
  }).join('') || '<p class="note" style="padding:0 4px">No teams yet.</p>';
}
function showTeamNew() {
  show('vTeamNew'); $('adminNoTeam').classList.add('hide');
  if (isOnline()) isAdmin().then(ok => $('adminNoTeam').classList.toggle('hide', !ok)).catch(() => {});
}
$('adminCard').onclick = renderAdmin;
$('toAdmin2').onclick = renderAdmin;
$('adRefresh').onclick = renderAdmin;
$('adBack').onclick = () => (st.team ? renderTeam() : showTeamNew());

// ---------------- team look (owner): colors + logo
let look = null, lookDirty = false;
function renderLook() {
  $('lookCard').classList.toggle('hide', st.role !== 'owner');
  if (st.role !== 'owner') return;
  const b = cleanBrand(st.team.settings?.brand);
  look = { primary: b.primary || DEFAULT_BRAND.primary, accent: b.accent || DEFAULT_BRAND.accent, logo: b.logo };
  lookDirty = false; $('bErr').textContent = ''; drawLook();
}
function drawLook() {
  $('bPrimary').value = look.primary; $('bAccent').value = look.accent;
  $('lookVal').innerHTML = `<i class="sw" style="background:${look.primary}"></i><i class="sw" style="background:${look.accent}"></i>${look.logo ? `<img class="swl" src="${look.logo}" alt="">` : ''}`;
  $('bLogoImg').classList.toggle('hide', !look.logo); $('bLogoNone').classList.toggle('hide', !!look.logo); $('bLogoRm').classList.toggle('hide', !look.logo);
  $('bPrevLogo').classList.toggle('hide', !look.logo);
  if (look.logo) { $('bLogoImg').src = look.logo; $('bPrevLogo').src = look.logo; }
  $('bPrevBar').style.background = look.primary; $('bPrevBar').style.color = onColor(look.primary);
  $('bPrevName').textContent = st.team.name;
  $('bPrevBtn').style.background = look.accent; $('bPrevBtn').style.color = onColor(look.accent);
  $('bSave').textContent = lookDirty ? 'Save' : 'Saved'; $('bSave').disabled = !lookDirty;
}
$('bPrimary').oninput = () => { look.primary = $('bPrimary').value; lookDirty = true; drawLook(); };
$('bAccent').oninput = () => { look.accent = $('bAccent').value; lookDirty = true; drawLook(); };
$('bLogoFile').onchange = async () => {
  const f = $('bLogoFile').files[0]; $('bLogoFile').value = ''; if (!f) return;
  try { look.logo = await shrinkLogo(f); lookDirty = true; $('bErr').textContent = ''; drawLook(); }
  catch (e) { $('bErr').textContent = e.message; }
};
$('bLogoRm').onclick = () => { look.logo = null; lookDirty = true; drawLook(); };
$('bReset').onclick = () => { look.primary = DEFAULT_BRAND.primary; look.accent = DEFAULT_BRAND.accent; lookDirty = true; drawLook(); };
$('bSave').onclick = async () => {
  const brand = {};
  if (look.primary !== DEFAULT_BRAND.primary) brand.primary = look.primary;
  if (look.accent !== DEFAULT_BRAND.accent) brand.accent = look.accent;
  if (look.logo) brand.logo = look.logo;
  const settings = { ...(st.team.settings || {}) };
  if (Object.keys(brand).length) settings.brand = brand; else delete settings.brand;
  st.team.settings = settings; st.team._dirty = true; st.team._rev = (st.team._rev || 0) + 1;
  await save.team(st.team); applyBrand(brand); lookDirty = false; drawLook(); scheduleSync(300);
};

// ---------------- boot
async function boot() {
  applyCachedBrand();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(e => console.warn('sw', e));
  askPersist();
  const params = new URLSearchParams(location.search);
  if (params.get('invite')) { await kv.set('pendingInvite', params.get('invite')); history.replaceState(null, '', location.pathname); note = 'Invite found. Sign in (or create an account with the invited email) to join the team.'; }
  if (/type=recovery/.test(location.hash)) recoveryMode = true;
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) { /* offline */ }
  if (recoveryMode) return renderLogin('Choose a new password.');
  if (session) return afterSignIn();
  const cached = await kv.get('user');
  if (cached && (!isOnline() || localStorage.getItem('bullpen-auth'))) { st.user = cached; return loadTeam(false); }
  renderLogin(note); note = '';
}
boot();
