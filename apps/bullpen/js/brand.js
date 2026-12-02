// Team look: colors + logo, stored in teams.settings.brand = { primary, accent, logo }.
// primary = top bar (and links); accent = main buttons and the charting bar.
// Used by the coach app and the player page. Text color on each is picked for contrast,
// so a light team color (gold, white, silver) still reads.

export const DEFAULT_BRAND = { primary: '#1f4f8f', accent: '#c2562b' };
const HEX = /^#[0-9a-f]{6}$/i;
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const CACHE = 'bullpen-brand';

const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// white or near-black text, whichever reads better on this background
export const onColor = bg => (contrast(bg, '#ffffff') >= contrast(bg, '#141a22') ? '#ffffff' : '#141a22');
// a version of the color dark enough to use as text on a white card
export function inkOf(hex) {
  let [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  let out = hex;
  for (let k = 0; k < 20 && contrast(out, '#ffffff') < 4.5; k++) {
    [r, g, b] = [r, g, b].map(v => Math.round(v * 0.85));
    out = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  return out;
}

// only trusted shapes get through (the brand comes from the database / a player link)
export function cleanBrand(b) {
  b = b && typeof b === 'object' ? b : {};
  return {
    primary: HEX.test(b.primary || '') ? b.primary.toLowerCase() : null,
    accent: HEX.test(b.accent || '') ? b.accent.toLowerCase() : null,
    logo: typeof b.logo === 'string' && b.logo.length <= 150000 && LOGO.test(b.logo) ? b.logo : null,
  };
}

export function applyBrand(raw, { cache = true } = {}) {
  const b = cleanBrand(raw), root = document.documentElement.style;
  const set = (name, val) => (val ? root.setProperty(name, val) : root.removeProperty(name));
  set('--grass', b.primary); set('--on-grass', b.primary && onColor(b.primary)); set('--grass-ink', b.primary && inkOf(b.primary));
  set('--clay', b.accent); set('--on-clay', b.accent && onColor(b.accent)); set('--clay-ink', b.accent && inkOf(b.accent));
  const img = document.getElementById('hLogo');
  if (img) { if (b.logo) img.src = b.logo; else img.removeAttribute('src'); img.classList.toggle('hide', !b.logo); }
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = b.primary || DEFAULT_BRAND.primary;
  if (cache) { try { b.primary || b.accent || b.logo ? localStorage.setItem(CACHE, JSON.stringify(b)) : localStorage.removeItem(CACHE); } catch (e) { /* storage blocked */ } }
  return b;
}
// last team look this device saw (so the sign-in / PIN screens look like the team's app)
export function applyCachedBrand() {
  try { const b = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (b) applyBrand(b, { cache: false }); } catch (e) { /* ignore */ }
}

// Shrink an uploaded image to at most 256px on its long side and re-encode it.
// Keeps transparency (PNG); falls back to JPEG if the PNG is still too big.
export async function shrinkLogo(file, max = 256) {
  if (!/^image\//.test(file.type)) throw new Error('Choose a picture file (PNG or JPG).');
  if (file.size > 15e6) throw new Error('That picture is too big. Try a smaller one.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Couldn\'t read that picture. Try a PNG or JPG.')); i.src = url; });
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    let out = c.toDataURL('image/png');
    if (out.length > 120000) {
      const ctx = c.getContext('2d'); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
      out = c.toDataURL('image/jpeg', 0.85);
    }
    if (out.length > 150000) throw new Error('That picture is too detailed. Try a simpler logo.');
    return out;
  } finally { URL.revokeObjectURL(url); }
}
