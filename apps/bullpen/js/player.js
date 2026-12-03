// Player link view: /player.html?p=<code>
// Read-only: the player's own pens (and nothing else), no sign-in. The database function
// bullpen_player_view decides what a link can see; a wrong or turned-off link gets nothing.
import { fetchPlayerView } from './sync.js';
import { createBullpen } from '../modules/bullpen/charting.js';
import { applyBrand } from './brand.js';
import { installCard } from './install.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DEFAULT_TYPES = [['FB', '#d1495b'], ['SL', '#2a7fdb'], ['CB', '#7d55d9'], ['CH', '#e0731b'], ['CT', '#c98f00'], ['SP', '#0e93a0']].map(([code, color]) => ({ code, color }));
const EXTRA = ['#8a5a2b', '#b8487f', '#6b4fa0', '#5c6f7e', '#e0663a', '#3949ab'];
const token = new URLSearchParams(location.search).get('p');
const CACHE = 'pv:' + token;
const VIEWS = ['vBoot', 'vPitcher', 'vSum'];
let teamName = 'Bullpen';

function show(id) { for (const v of VIEWS) $(v)?.classList.toggle('hide', v !== id); window.scrollTo(0, 0); }
function setHeader({ titleHtml, metaHtml, done } = {}) {
  $('hTitle').innerHTML = titleHtml ?? esc(teamName);
  $('hmeta').innerHTML = metaHtml ?? 'Bullpen';
  if (done && $('hDone')) $('hDone').onclick = done;
}
function fail(msg) {
  show('vBoot');
  $('vBoot').innerHTML = `<div class="card login"><h2>This link isn't working</h2><p>${esc(msg || 'It may have been turned off, or part of it is missing. Ask your coach to send it again.')}</p></div>`;
}

async function load() {
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return fail();
  let data = null, savedAt = null;
  try {
    data = await fetchPlayerView(token);
    try { data ? localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), data })) : localStorage.removeItem(CACHE); } catch (e) { /* storage full or blocked */ }
  } catch (e) {
    // offline: show the last copy this phone saw
    let c = null; try { c = JSON.parse(localStorage.getItem(CACHE) || 'null'); } catch (e2) { /* ignore */ }
    if (!c) return fail('Connect to the internet to load your pens.');
    data = c.data; savedAt = c.at;
  }
  if (!data || !data.player) return fail();

  teamName = data.team?.name || 'Bullpen';
  applyBrand(data.team?.brand, { cache: false });
  document.title = `${data.player.first_name}'s pens`;
  const P = data.player;
  let types = Array.isArray(data.team?.pitch_types) && data.team.pitch_types.length ? data.team.pitch_types : DEFAULT_TYPES;
  types = types.map((t, i) => typeof t === 'string' ? { code: t, color: (DEFAULT_TYPES.find(d => d.code === t) || { color: EXTRA[i % EXTRA.length] }).color } : t);
  const sessions = (data.sessions || []).map(s => ({
    ...s, player_id: P.id, _done: true,
    _pitches: (s.pitches || []).map(p => ({ ...p, session_id: s.id })),
  }));
  // pitch types used in pens but missing from the team list still get a color
  for (const code of new Set(sessions.flatMap(s => s._pitches.map(p => p.pitch_type)))) {
    if (!types.some(t => t.code === code)) types.push({ code, color: EXTRA[types.length % EXTRA.length] });
  }

  const module = createBullpen({
    root: $('main'), show, setHeader,
    player: id => (id === P.id ? P : null), players: () => [P], pitchTypes: () => types,
    addPitchType() {}, save() {}, remove() {}, exit: () => module.openPitcher(P.id),
    canEdit: () => false, canDelete: () => false, isStaff: () => false,
    sessions: () => sessions, editPlayer() {}, back: null, pitcherTitle: () => teamName,
  });
  module.openPitcher(P.id);
  $('pvNote').textContent = savedAt
    ? `Offline: showing your pens as of ${new Date(savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`
    : 'Only your coaches can change your pens.';
  installCard($('instPlayer'), { text: 'Check your pens anytime: add this page to your {device}.', title: 'Your pens, one tap away',
    blurb: 'A few seconds, no App Store. Once it\'s on your Home Screen, this page opens straight to your pens like any other app.',
    after: 'The Home Screen icon keeps your private link, so you won\'t need the text again.' });
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(() => {});
load();
