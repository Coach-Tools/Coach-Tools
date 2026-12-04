// Test double for supabase-js (only the calls the Bullpen app uses).
// "Server" data lives in localStorage key mockdb so it is shared by every page in a browser
// context, and rules mirror the real database: team membership, owner-only settings/invites,
// player-on-team check, pitch team_id from its session, unique (session_id, seq).
(function () {
  const DBKEY = 'mockdb';
  const EMPTY = () => ({ users: [], teams: [], team_members: [], team_invites: [], players: [], bullpen_sessions: [], bullpen_pitches: [], bullpen_player_links: [], bullpen_charter_access: [], bullpen_charter_devices: [] });
  const load = () => ({ ...EMPTY(), ...(JSON.parse(localStorage.getItem(DBKEY) || 'null') || {}) });
  const store = db => localStorage.setItem(DBKEY, JSON.stringify(db));
  const log = (window.__mockLog = window.__mockLog || []);
  const uuid = () => crypto.randomUUID();
  const offline = () => navigator.onLine === false;
  const netErr = { message: 'TypeError: Failed to fetch' };

  function createClient(url, key, opts) {
    const SKEY = (opts && opts.auth && opts.auth.storageKey) || 'sb-auth';
    const listeners = [];
    const getSess = () => JSON.parse(localStorage.getItem(SKEY) || 'null');
    const uid = () => getSess()?.user?.id;
    const isAnon = () => !!getSess()?.user?.is_anonymous;
    const isMember = (db, t) => db.team_members.some(m => m.team_id === t && m.user_id === uid());
    const isOwner = (db, t) => db.team_members.some(m => m.team_id === t && m.user_id === uid() && m.role === 'owner');
    const isStaff = (db, t) => db.team_members.some(m => m.team_id === t && m.user_id === uid() && (m.role === 'owner' || m.role === 'coach'));
    const chartedByMe = (db, sid) => db.bullpen_sessions.some(s => s.id === sid && s.charted_by === uid() && isMember(db, s.team_id));
    const canSee = (db, table, r) => {
      switch (table) {
        case 'teams': return isMember(db, r.id);
        case 'team_members': return isMember(db, r.team_id);
        case 'team_invites': return isOwner(db, r.team_id);
        case 'bullpen_player_links': return isStaff(db, r.team_id);
        case 'bullpen_charter_devices': return isStaff(db, r.team_id);
        case 'bullpen_charter_access': return false;   // no API access at all
        default: return isMember(db, r.team_id);
      }
    };
    // mirrors the bullpen_charter_role policies (old = row before an update/delete)
    const canWrite = (db, table, r, op, old) => {
      switch (table) {
        case 'teams': return op === 'insert' ? r.created_by === uid() && !isAnon() : isOwner(db, r.id);   // PIN devices can't create teams
        case 'bullpen_charter_access': case 'bullpen_charter_devices': return false;   // only through the rpc functions
        case 'team_invites': return isOwner(db, r.team_id);
        case 'team_members': return isOwner(db, r.team_id) || (op === 'delete' && r.user_id === uid());
        case 'players': return isStaff(db, r.team_id);
        case 'bullpen_sessions': {
          const mine = x => isMember(db, x.team_id) && x.charted_by === uid();
          if (op === 'delete') return isStaff(db, r.team_id);
          if (op === 'update') return isStaff(db, old.team_id) ? isStaff(db, r.team_id) : (mine(old) && mine(r));
          return isStaff(db, r.team_id) || mine(r);
        }
        case 'bullpen_pitches': return isStaff(db, r.team_id) || chartedByMe(db, r.session_id);
        case 'bullpen_player_links': return isStaff(db, r.team_id);
        default: return isMember(db, r.team_id);
      }
    };
    function beforeWrite(db, table, r) {
      if (table === 'teams') { r.created_by = r.created_by || uid(); r.settings = r.settings || { pitch_types: [{ code: 'FB', color: '#d1495b' }, { code: 'SL', color: '#2a7fdb' }, { code: 'CB', color: '#7d55d9' }, { code: 'CH', color: '#e0731b' }, { code: 'CT', color: '#c98f00' }, { code: 'SP', color: '#0e93a0' }], target_mode: 'zone', velo_source: 'Radar gun', chart_view: 'catcher', velo_enabled: true, intended_enabled: true }; }
      if (table === 'bullpen_sessions') {
        r.charted_by = r.charted_by || uid(); r.created_at = r.created_at || new Date().toISOString();
        if (!db.players.some(p => p.id === r.player_id && p.team_id === r.team_id)) throw { message: 'Player is not on this team' };
      }
      if (table === 'teams' && ((r.settings || {}).brand || {}).logo && r.settings.brand.logo.length > 150000) throw { message: 'violates check constraint "teams_brand_logo_size"' };
      if (table === 'team_invites' && !['owner', 'coach'].includes(r.role)) throw { message: 'new row violates check constraint "team_invites_role_check"' };
      if (table === 'bullpen_player_links') {
        if (!db.players.some(p => p.id === r.player_id && p.team_id === r.team_id)) throw { message: 'Player is not on this team' };
        if (!r.revoked_at && db.bullpen_player_links.some(x => x.id !== r.id && x.player_id === r.player_id && !x.revoked_at)) throw { message: 'duplicate key value violates unique constraint "bullpen_player_links_one_active"' };
      }
      if (table === 'bullpen_pitches') {
        const s = db.bullpen_sessions.find(s => s.id === r.session_id); if (!s) throw { message: 'Unknown bullpen session' };
        r.team_id = s.team_id; r.created_at = r.created_at || new Date().toISOString();
        if (db.bullpen_pitches.some(p => p.id !== r.id && p.session_id === r.session_id && p.seq === r.seq)) throw { message: 'duplicate key value violates unique constraint "bullpen_pitches_session_id_seq_key"' };
        const z = r.intended_x_min != null, sp = r.intended_x != null; if (z && sp) throw { message: 'check constraint bullpen_pitches_one_target' };
      }
    }
    function afterInsert(db, table, r) { if (table === 'teams') db.team_members.push({ team_id: r.id, user_id: r.created_by, role: 'owner' }); }

    function from(table) {
      const q = { table, op: 'select', filters: [], cols: '*', order: null, range: null, single: false, rows: null, vals: null };
      const b = {
        select(cols) { if (q.op === 'select') q.cols = cols || '*'; return b; },
        insert(rows) { q.op = 'insert'; q.rows = [].concat(rows); return b; },
        upsert(rows) { q.op = 'upsert'; q.rows = [].concat(rows); return b; },
        update(vals) { q.op = 'update'; q.vals = vals; return b; },
        delete() { q.op = 'delete'; return b; },
        eq(c, v) { q.filters.push(r => r[c] === v); return b; },
        in(c, a) { q.filters.push(r => a.includes(r[c])); return b; },
        gte(c, v) { q.filters.push(r => r[c] >= v); return b; },
        is(c, v) { q.filters.push(r => (r[c] ?? null) === v); return b; },
        order(c, o) { q.order = [c, !(o && o.ascending === false)]; return b; },
        range(a, z) { q.range = [a, z]; return b; },
        maybeSingle() { q.single = true; return b; },
        then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
      };
      function run() {
        log.push({ table, op: q.op });
        if (offline()) return { data: null, error: netErr };
        if (!uid()) return { data: null, error: { message: 'JWT missing' } };
        const db = load();
        try {
          const T = db[table];
          if (q.op === 'select') {
            let out = T.filter(r => canSee(db, table, r)).filter(r => q.filters.every(f => f(r)));
            if (q.order) { const [c, asc] = q.order; out.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
            if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
            out = JSON.parse(JSON.stringify(out));
            if (table === 'team_members' && /teams\(/.test(q.cols)) out = out.map(m => ({ role: m.role, team_id: m.team_id, teams: db.teams.find(t => t.id === m.team_id) }));
            return { data: q.single ? (out[0] || null) : out, error: null };
          }
          if (q.op === 'insert' || q.op === 'upsert') {
            for (const r0 of q.rows) {
              const r = { ...r0 }; r.id = r.id || uuid();
              const i = T.findIndex(x => x.id === r.id);
              if (i >= 0 && q.op === 'insert') throw { message: 'duplicate key' };
              const merged = i >= 0 ? { ...T[i], ...r } : r;
              if (table === 'teams' && i < 0) merged.created_by = merged.created_by || uid();
              beforeWrite(db, table, merged);   // BEFORE triggers run first, then the policy check (as in Postgres)
              if (!canWrite(db, table, merged, i >= 0 ? 'update' : 'insert', i >= 0 ? T[i] : null)) throw { message: 'new row violates row-level security policy for table "' + table + '"' };
              if (i >= 0) T[i] = merged; else { T.push(merged); afterInsert(db, table, merged); }
            }
            store(db); return { data: null, error: null };
          }
          if (q.op === 'update') {
            for (const r of T.filter(r => canSee(db, table, r) && q.filters.every(f => f(r)))) { const next = { ...r, ...q.vals }; if (canWrite(db, table, next, 'update', r)) Object.assign(r, q.vals); }
            store(db); return { data: null, error: null };
          }
          if (q.op === 'delete') {
            db[table] = T.filter(r => !(canSee(db, table, r) && canWrite(db, table, r, 'delete', r) && q.filters.every(f => f(r))));
            if (table === 'team_members') db.bullpen_charter_devices = db.bullpen_charter_devices.filter(d => db.team_members.some(m => m.team_id === d.team_id && m.user_id === d.user_id));   // FK cascade
            store(db); return { data: null, error: null };
          }
        } catch (e) { return { data: null, error: { message: e.message || String(e) } }; }
      }
      return b;
    }

    const auth = {
      async getSession() { return { data: { session: getSess() }, error: null }; },
      async signUp({ email, password }) {
        if (offline()) return { data: {}, error: netErr };
        const db = load(); if (db.users.some(u => u.email === email)) return { data: {}, error: { message: 'User already registered' } };
        const user = { id: uuid(), email, password }; db.users.push(user); store(db);
        const session = { access_token: 't', user: { id: user.id, email } }; localStorage.setItem(SKEY, JSON.stringify(session));
        listeners.forEach(f => f('SIGNED_IN', session)); return { data: { session, user: session.user }, error: null };
      },
      async signInWithPassword({ email, password }) {
        if (offline()) return { data: {}, error: netErr };
        const u = load().users.find(u => u.email === email && u.password === password);
        if (!u) return { data: {}, error: { message: 'Invalid login credentials' } };
        const session = { access_token: 't', user: { id: u.id, email } }; localStorage.setItem(SKEY, JSON.stringify(session));
        listeners.forEach(f => f('SIGNED_IN', session)); return { data: { session }, error: null };
      },
      async signInAnonymously() {   // needs "Allow anonymous sign-ins" on the real project
        if (offline()) return { data: {}, error: netErr };
        if (localStorage.getItem('mockNoAnon')) return { data: {}, error: { message: 'Anonymous sign-ins are disabled' } };
        const db = load(), user = { id: uuid(), email: null, is_anonymous: true }; db.users.push(user); store(db);
        const session = { access_token: 't', user }; localStorage.setItem(SKEY, JSON.stringify(session));
        listeners.forEach(f => f('SIGNED_IN', session)); return { data: { session, user }, error: null };
      },
      async signOut() { localStorage.removeItem(SKEY); listeners.forEach(f => f('SIGNED_OUT', null)); return { error: null }; },
      onAuthStateChange(f) { listeners.push(f); return { data: { subscription: { unsubscribe() {} } } }; },
      async resetPasswordForEmail() { return { error: null }; },
      async updateUser() { return { error: null }; },
    };

    async function rpc(name, args) {
      if (offline()) return { data: null, error: netErr };
      if (name === 'bullpen_player_view') {   // same shape and limits as the real function; no sign-in needed
        const db = load(), l = db.bullpen_player_links.find(x => x.token === args.link_token && !x.revoked_at);
        if (!l) return { data: null, error: null };
        const t = db.teams.find(x => x.id === l.team_id), p = db.players.find(x => x.id === l.player_id && x.team_id === l.team_id);
        const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k] ?? null]));
        const sessions = db.bullpen_sessions.filter(s => s.player_id === l.player_id && s.team_id === l.team_id)
          .sort((a, b) => (b.session_date + b.created_at).localeCompare(a.session_date + a.created_at))
          .map(s => ({ ...pick(s, ['id', 'session_date', 'pen_type', 'velo_enabled', 'intended_enabled', 'target_mode', 'velo_source', 'created_at', 'notes']),
            pitches: db.bullpen_pitches.filter(x => x.session_id === s.id).sort((a, b) => a.seq - b.seq)
              .map(x => pick(x, ['id', 'seq', 'pitch_type', 'intended_x', 'intended_y', 'intended_x_min', 'intended_x_max', 'intended_y_min', 'intended_y_max', 'actual_x', 'actual_y', 'velo', 'result'])) }));
        return { data: { team: { name: t.name, pitch_types: (t.settings || {}).pitch_types || null, brand: (t.settings || {}).brand || null }, player: pick(p, ['id', 'first_name', 'last_name', 'jersey', 'throws', 'grad_year']), sessions }, error: null };
      }
      const db = load(), me = getSess()?.user;
      if (name === 'accept_team_invite') {
        const inv = db.team_invites.find(i => i.token === args.invite_token && !i.accepted_at && i.email.toLowerCase() === (me?.email || '').toLowerCase());
        if (!inv) return { data: null, error: { message: 'Invite not found or already used' } };
        if (!db.team_members.some(m => m.team_id === inv.team_id && m.user_id === me.id)) db.team_members.push({ team_id: inv.team_id, user_id: me.id, role: inv.role });
        inv.accepted_at = new Date().toISOString(); store(db); return { data: inv.team_id, error: null };
      }
      // app admin: the creator of the first team (same as bullpen_admin_usage.sql's first admin)
      const isAdm = () => !!me && (me.id === adminId() || (db.app_admin_emails || []).includes(me.email));
      const adminId = () => [...db.teams].sort((x, y) => String(x.created_at || '').localeCompare(String(y.created_at || '')))[0]?.created_by;
      if (name === 'bullpen_is_admin') return { data: isAdm(), error: null };
      if (name === 'bullpen_admin_usage') {
        if (!isAdm()) return { data: null, error: { message: 'Not allowed' } };
        const wk = Date.now() - 7 * 864e5, mo = Date.now() - 30 * 864e5, ts = s => new Date(s.created_at || s.session_date).getTime();
        return { data: db.teams.map(t => {
          const S = db.bullpen_sessions.filter(s => s.team_id === t.id), M = db.team_members.filter(m => m.team_id === t.id);
          const adm = db.team_members.some(m => m.team_id === t.id && m.role === 'owner' && (db.users.find(u => u.id === m.user_id) || {}).email && (db.app_admin_emails || []).includes(db.users.find(u => u.id === m.user_id).email));
          return { admin_team: adm, id: t.id, name: t.name, school: t.school || null, created_at: t.created_at || new Date().toISOString(),
            owner_email: (db.users.find(u => u.id === t.created_by) || {}).email || null,
            coaches: M.filter(m => m.role !== 'charter').length, devices: M.filter(m => m.role === 'charter').length,
            pitchers: db.players.filter(p => p.team_id === t.id && p.active !== false).length,
            pens: S.length, pens_7d: S.filter(s => ts(s) > wk).length, pens_30d: S.filter(s => ts(s) > mo).length,
            pitches: db.bullpen_pitches.filter(x => x.team_id === t.id).length,
            last_pen: S.length ? S.map(s => s.created_at).sort().pop() : null, last_active: new Date().toISOString() };
        }), error: null };
      }
      // charting code: same rules as bullpen_charter_code.sql
      const norm = c => String(c || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (name === 'bullpen_charter_set_code') {
        if (!me || !isOwner(db, args.team)) return { data: null, error: { message: 'Only the team owner can change the charting code' } };
        let a = db.bullpen_charter_access.find(x => x.team_id === args.team);
        if (args.new_code == null) { if (a) a.enabled = false; store(db); return { data: null, error: null }; }
        const n = norm(args.new_code);
        if (!/^[A-Z0-9]{4,30}$/.test(n)) return { data: null, error: { message: 'Use 4 to 30 letters and numbers' } };
        if (db.bullpen_charter_access.some(x => x.team_code === n && x.team_id !== args.team)) return { data: null, error: { message: 'Another team already uses that code. Add something to it (a number or your town).' } };
        if (!a) { a = { team_id: args.team }; db.bullpen_charter_access.push(a); }
        Object.assign(a, { team_code: n, code_display: args.new_code.trim().slice(0, 40), enabled: true, updated_at: new Date().toISOString() });
        store(db); return { data: a.code_display, error: null };
      }
      if (name === 'bullpen_charter_info') {
        if (!me || !isStaff(db, args.team)) return { data: null, error: null };
        const a = db.bullpen_charter_access.find(x => x.team_id === args.team);
        return { data: a ? { code: a.code_display, enabled: !!a.enabled, updated_at: a.updated_at } : { code: null, enabled: false }, error: null };
      }
      if (name === 'bullpen_charter_join') {
        if (!me) return { data: { ok: false, error: 'not_signed_in' }, error: null };
        db.bullpen_charter_attempts = db.bullpen_charter_attempts || [];
        let tr = db.bullpen_charter_attempts.find(x => x.user_id === me.id);
        if (tr && tr.locked_until && tr.locked_until > Date.now()) return { data: { ok: false, error: 'locked', minutes: Math.ceil((tr.locked_until - Date.now()) / 60000) }, error: null };
        const a = db.bullpen_charter_access.find(x => x.enabled && x.team_code === norm(args.code));
        if (!a) {
          if (!tr) { tr = { user_id: me.id, failed_count: 0 }; db.bullpen_charter_attempts.push(tr); }
          tr.failed_count += 1;
          if (tr.failed_count >= 10) { tr.failed_count = 0; tr.locked_until = Date.now() + 15 * 60000; store(db); return { data: { ok: false, error: 'locked', minutes: 15 }, error: null }; }
          store(db); return { data: { ok: false, error: 'bad_code' }, error: null };
        }
        db.bullpen_charter_attempts = db.bullpen_charter_attempts.filter(x => x.user_id !== me.id);
        let m = db.team_members.find(x => x.team_id === a.team_id && x.user_id === me.id);
        if (!m) { m = { team_id: a.team_id, user_id: me.id, role: 'charter' }; db.team_members.push(m); }
        if (m.role === 'charter') {
          const d = db.bullpen_charter_devices.find(x => x.team_id === a.team_id && x.user_id === me.id);
          const label = (args.device_label || '').trim().slice(0, 60) || null;
          if (d) d.label = label; else db.bullpen_charter_devices.push({ team_id: a.team_id, user_id: me.id, label, joined_at: new Date().toISOString() });
        }
        store(db); return { data: { ok: true, team_id: a.team_id }, error: null };
      }
      return { data: null, error: { message: 'unknown rpc' } };
    }
    return { from, auth, rpc };
  }
  window.supabase = { createClient };
})();
