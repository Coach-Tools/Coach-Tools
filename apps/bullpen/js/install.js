// "Add to your home screen" card + how-to sheet (same idea as the leadership app's).
// iPhone/iPad: Apple doesn't let a site install itself, so the sheet shows the Safari steps.
// Android/Chromebook: a real Install button when the browser offers one, else the Chrome menu steps.
// Hidden when already running from the home screen, and once dismissed on this device.

const VIDEO_URL = null;   // a short "how to add it" video; set to a link to show "Watch how"
const DISMISS_KEY = 'bullpen-install-dismissed';

let deferred = null;      // Android/Chrome's install prompt, kept until the button is tapped
const listeners = new Set();
const hostDraw = new WeakMap();   // one redraw per card spot
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; listeners.forEach(f => f()); });
window.addEventListener('appinstalled', () => { deferred = null; markDismissed(); listeners.forEach(f => f()); });

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
const ua = () => navigator.userAgent;
export const isIOS = () => /iPhone|iPad|iPod/.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(ua());
const inAppBrowser = () => /GSA\/|FBAN|FBAV|Instagram|Line\/|Snapchat|Twitter/.test(ua());
const device = () => (/iPad/.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone|iPod/.test(ua()) ? 'iPhone' : 'phone');
const dismissed = () => { try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch (e) { return false; } };
function markDismissed() { try { localStorage.setItem(DISMISS_KEY, '1'); } catch (e) { /* storage blocked */ } }
// worth showing at all on this device right now
const canOffer = () => !isStandalone() && (isIOS() || isAndroid() || !!deferred);

const ICON_PHONE = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18h3"/></svg>';
const ICON_SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Put the card into `host` (an element). opts:
 *   text     card line            title  sheet heading
 *   blurb    sheet intro          after  last note (what to do once it's on the home screen)
 *   sticky   true = ignore an earlier dismiss (e.g. charting setup, where it really matters)
 */
export function installCard(host, opts) {
  if (!host) return;
  host.innerHTML = '';
  const draw = () => {
    host.innerHTML = '';
    if (!canOffer() || (!opts.sticky && dismissed())) return;
    const card = document.createElement('div');
    card.className = 'inst';
    card.innerHTML = `<span class="inst-ic">${ICON_PHONE}</span><span class="inst-tx">${esc(opts.text.replace('{device}', device()))}</span>
      <button type="button" class="inst-go">Add it</button><button type="button" class="inst-x" aria-label="Not now">✕</button>`;
    card.querySelector('.inst-go').onclick = () => openSheet(opts);
    card.querySelector('.inst-x').onclick = () => { markDismissed(); host.innerHTML = ''; };
    host.append(card);
  };
  if (hostDraw.has(host)) listeners.delete(hostDraw.get(host));
  hostDraw.set(host, draw); listeners.add(draw);
  draw();
}

export function openSheet(opts) {
  document.getElementById('instSheet')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'instSheet'; wrap.className = 'inst-back';
  const ios = isIOS(), dev = device();
  let steps, top = '';
  if (ios) {
    steps = [`Tap <b>Share</b> ${ICON_SHARE} in Safari. (If you don't see it, tap <b>•••</b> at the bottom first.)`,
      'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>.'];
  } else if (deferred) {
    steps = null;
    top = '<button type="button" class="go inst-now">Install</button>';
  } else {
    steps = ['Tap the <b>⋮</b> menu at the top right of Chrome.', 'Tap <b>Add to home screen</b> (or <b>Install app</b>).', 'Tap <b>Add</b> or <b>Install</b>.'];
  }
  const openIn = ios ? 'Safari' : 'Chrome';
  wrap.innerHTML = `<div class="inst-sheet" role="dialog" aria-modal="true" aria-labelledby="instTitle">
    <div class="inst-head"><h2 id="instTitle">${esc(opts.title)}</h2><button type="button" class="inst-x" aria-label="Close">✕</button></div>
    <p>${esc(opts.blurb.replace('{device}', dev))}</p>
    ${top}
    ${steps ? `<ol class="inst-steps">${steps.map(s => `<li><span>${s}</span></li>`).join('')}</ol>` : ''}
    ${VIDEO_URL ? `<a class="inst-vid" href="${esc(VIDEO_URL)}" target="_blank" rel="noopener"><span aria-hidden="true">▶</span> Watch how (short video)</a>` : ''}
    <p class="note">${inAppBrowser() ? `<b>You're in another app's browser.</b> ` : ''}Opened from Gmail, a text or another app? Open this page in ${openIn} first. ${esc(opts.after || '')}</p>
    <button type="button" class="inst-close">Close</button>
  </div>`;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
  wrap.querySelectorAll('.inst-x, .inst-close').forEach(b => (b.onclick = close));
  const now = wrap.querySelector('.inst-now');
  if (now) now.onclick = async () => {
    const p = deferred; deferred = null;
    if (!p) return close();
    p.prompt(); const r = await p.userChoice.catch(() => null);
    if (r?.outcome === 'accepted') markDismissed();
    close(); listeners.forEach(f => f());
  };
  document.addEventListener('keydown', onKey);
  document.body.append(wrap);
  wrap.querySelector('.inst-sheet .inst-x').focus();
}
