// Talking to Supabase: sign-in, team setup, and syncing the device's data.
// Local-first: the app saves to the device, then sync() uploads what changed and
// downloads what other coaches/devices added. Every record gets its id on the device,
// so a half-finished upload simply finishes next time (upserts never duplicate).
import { CONFIG } from '../config.js';

export const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'bullpen-auth', detectSessionInUrl: true },
});

const clean = o => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
const must = ({ data, error }) => { if (error) throw error; return data; };
const chunk = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };

async function fetchAll(make) {
  const out = []; const page = 1000;
  for (let from = 0; ; from += page) {
    const rows = must(await make().range(from, from + page - 1));
    out.push(...rows); if (rows.length < page) return out;
  }
}

export const isOnline = () => navigator.onLine !== false;

export async function myTeams(userId) {
  return must(await sb.from('team_members').select('role, team_id, teams(id, name, school, settings)').eq('user_id', userId));
}

export async function createTeam(name, school) {
  const id = crypto.randomUUID();
  must(await sb.from('teams').insert({ id, name, school: school || null }));
  return id;
}

export async function acceptInvite(token) {
  return must(await sb.rpc('accept_team_invite', { invite_token: token }));
}

export async function createInvite(teamId, email, role = 'coach') {
  const row = { id: crypto.randomUUID(), team_id: teamId, email: email.trim().toLowerCase(), role, token: crypto.randomUUID() };
  must(await sb.from('team_invites').insert(row));
  return row;
}

export async function openInvites(teamId) {
  return must(await sb.from('team_invites').select('id, email, role, token, created_at').eq('team_id', teamId).is('accepted_at', null).order('created_at', { ascending: false }));
}

export async function deleteInvite(id) { must(await sb.from('team_invites').delete().eq('id', id)); }

// ---- player share links (one active link per player; coaches only)
export async function getPlayerLink(playerId) {
  return must(await sb.from('bullpen_player_links').select('id, token, created_at').eq('player_id', playerId).is('revoked_at', null).maybeSingle());
}
export async function createPlayerLink(teamId, playerId) {
  const row = { id: crypto.randomUUID(), team_id: teamId, player_id: playerId, token: crypto.randomUUID() };
  must(await sb.from('bullpen_player_links').insert(row));
  return row;
}
export async function revokePlayerLink(id) {
  must(await sb.from('bullpen_player_links').update({ revoked_at: new Date().toISOString() }).eq('id', id));
}
// what a player sees from his link (no sign-in); null when the link is wrong or turned off
export async function fetchPlayerView(token) {
  return must(await sb.rpc('bullpen_player_view', { link_token: token }));
}

// ---- charting devices: team code + PIN instead of an email account
// device signs in without an email, then joins the team as a charter
export async function charterSignIn() {
  const { data } = await sb.auth.getSession();
  if (data.session) return data.session;
  const { data: d, error } = await sb.auth.signInAnonymously();
  if (error) throw error;
  return d.session;
}
// -> { ok, team_id } or { ok:false, error:'bad_code'|'locked'|'not_signed_in', minutes }
export async function charterJoin(code, label) {
  return must(await sb.rpc('bullpen_charter_join', { code, device_label: label }));
}
export async function charterInfo(teamId) { return must(await sb.rpc('bullpen_charter_info', { team: teamId })); }
export async function setCharterCode(teamId, code) { return must(await sb.rpc('bullpen_charter_set_code', { team: teamId, new_code: code })); }
export async function charterDevices(teamId) {
  return must(await sb.from('bullpen_charter_devices').select('user_id,label,joined_at').eq('team_id', teamId).order('joined_at'));
}
// removing the membership removes the device (and stops it charting)
export async function removeMember(teamId, userId) {
  must(await sb.from('team_members').delete().eq('team_id', teamId).eq('user_id', userId));
}

// ---- app admin (the coach who runs the app): per-team counts only
export async function isAdmin() { const { data, error } = await sb.rpc('bullpen_is_admin'); return !error && data === true; }
export async function adminUsage() { return must(await sb.rpc('bullpen_admin_usage')) || []; }

export async function memberCount(teamId) {
  return must(await sb.from('team_members').select('user_id').eq('team_id', teamId)).length;
}

/**
 * Upload everything waiting on the device, then download the team's latest data.
 * st: { team, role, players[], sessions: Map, deletedSessions[] }
 * save: { player(p), session(s), team(t), deletedSessions(list), players(list) }
 */
export async function sync(st, save) {
  if (!isOnline()) return { offline: true };
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return { signedOut: true };
  const teamId = st.team.id;

  // 1. players (sessions need their pitcher to exist first)
  const dirtyPlayers = st.players.filter(p => p._dirty);
  if (dirtyPlayers.length) {
    const snap = dirtyPlayers.map(p => [p, p._rev]);
    must(await sb.from('players').upsert(dirtyPlayers.map(clean), { onConflict: 'id' }));
    for (const [p, rev] of snap) if (p._rev === rev) p._dirty = false;
    await save.players(st.players);
  }

  // 2. team settings (only owners may change them; for others the update changes nothing)
  if (st.team._dirty && st.role === 'owner') {
    const rev = st.team._rev;
    must(await sb.from('teams').update({ settings: st.team.settings }).eq('id', teamId));
    if (st.team._rev === rev) st.team._dirty = false;
    await save.team(st.team);
  }

  // 3. pens deleted on this device
  for (const id of [...st.deletedSessions]) {
    must(await sb.from('bullpen_pitches').delete().eq('session_id', id));
    must(await sb.from('bullpen_sessions').delete().eq('id', id));
    st.deletedSessions = st.deletedSessions.filter(x => x !== id);
    await save.deletedSessions(st.deletedSessions);
  }

  // 4. pens: session row, then removed pitches, then all pitches (upsert by id)
  let uploaded = 0;
  for (const s of [...st.sessions.values()].filter(s => s._dirty)) {
    const rev = s._rev, deleted = [...(s._deleted || [])];
    must(await sb.from('bullpen_sessions').upsert(clean(s), { onConflict: 'id' }));
    for (const ids of chunk(deleted, 200)) must(await sb.from('bullpen_pitches').delete().in('id', ids));
    const rows = (s._pitches || []).map(clean);
    for (const part of chunk(rows, 500)) must(await sb.from('bullpen_pitches').upsert(part, { onConflict: 'id' }));
    const now = st.sessions.get(s.id);
    if (now) {
      now._deleted = (now._deleted || []).filter(id => !deleted.includes(id));
      if (now._rev === rev) now._dirty = false;
      now._synced = true;
      await save.session(now);
    }
    uploaded++;
  }

  // 5. download: team, roster, recent pens from every device
  const t = must(await sb.from('teams').select('id, name, school, settings').eq('id', teamId).maybeSingle());
  if (t && !st.team._dirty) { Object.assign(st.team, t); await save.team(st.team); }

  const players = must(await sb.from('players').select('*').eq('team_id', teamId).order('last_name'));
  const localDirty = new Map(st.players.filter(p => p._dirty).map(p => [p.id, p]));
  st.players = [...players.map(p => localDirty.get(p.id) || p), ...[...localDirty.values()].filter(p => !players.some(x => x.id === p.id))];
  await save.players(st.players);

  const since = new Date(Date.now() - CONFIG.historyDays * 864e5).toISOString().slice(0, 10);
  const remote = await fetchAll(() => sb.from('bullpen_sessions').select('*').eq('team_id', teamId).gte('session_date', since).order('session_date', { ascending: false }));
  const remoteIds = new Set(remote.map(s => s.id));
  const need = remote.filter(r => { const l = st.sessions.get(r.id); return !(l && l._dirty) && !st.deletedSessions.includes(r.id); });
  const byS = new Map();
  for (const ids of chunk(need.map(s => s.id), 100)) {
    const rows = await fetchAll(() => sb.from('bullpen_pitches').select('*').in('session_id', ids).order('seq'));
    for (const r of rows) { if (!byS.has(r.session_id)) byS.set(r.session_id, []); byS.get(r.session_id).push(r); }
  }
  for (const r of need) {
    const l = st.sessions.get(r.id);
    const merged = { ...r, _pitches: (byS.get(r.id) || []).map(stripView), _deleted: [], _dirty: false, _synced: true, _rev: l?._rev || 0, _view: l?._view || st.team.settings?.chart_view || 'catcher', _done: l ? l._done : true };
    st.sessions.set(r.id, merged); await save.session(merged);
  }
  // pens deleted on another device: drop local copies that were uploaded before and are gone now
  for (const l of [...st.sessions.values()]) {
    if (l._synced && !l._dirty && l.session_date >= since && !remoteIds.has(l.id)) { st.sessions.delete(l.id); await save.removeSession(l.id); }
  }
  return { uploaded };
}

const stripView = r => { const { team_id, created_at, ...rest } = r; return rest; };
