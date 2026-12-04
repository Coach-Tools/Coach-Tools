# Coach Tools

Standalone tools for coaching staffs, built to plug into the Parkview Team Hub later.
First tool: **Bullpen**, pitch-by-pitch bullpen charting that works offline on an iPad.

```
apps/bullpen/                 the Bullpen web app (plain HTML/JS, no build step)
  index.html, styles.css      app shell
  config.js                   Supabase project URL + public (anon) key
  js/app.js                   sign-in, team, roster, start/resume pens, history, sync status
  js/sync.js                  Supabase calls + upload/download (local-first)
  js/store.js                 on-device storage (IndexedDB)
  modules/bullpen/            self-contained charting module (moves into the hub later)
    geometry.js               zone coordinates, target areas, hit/miss math (matches the DB views)
    charting.js               charting + pen summary screens
  sw.js, manifest.webmanifest, icons/   installable + offline
  vercel.json, _headers       hosting headers (Vercel; Cloudflare Pages)
supabase/migrations/          database changes (see "Database" below)
tests/bullpen/                browser tests against a stand-in database
```

## Setting it up (one time, about 10 minutes)

### 1. Put it on the web with Vercel (free)
The repo is public, so Vercel's free Hobby plan can deploy it. (A *private* repo in a GitHub organization needs Vercel Pro; if the repo goes private again, use Cloudflare Pages below instead.)
1. vercel.com → **Continue with GitHub** (the account that owns the Coach-Tools organization) → free **Hobby** plan.
2. **Add New… → Project** → import **Coach-Tools/coach-tools**.
3. On the setup screen:
   - **Root Directory:** click Edit → choose `apps/bullpen`
   - **Framework Preset:** `Other`
   - Leave Build Command, Output Directory and Install Command **empty** (there is nothing to build).
4. **Deploy.** You get an address like `https://coach-tools.vercel.app`. Every push to `main` redeploys automatically.

**Alternative: Cloudflare Pages (free, works with private org repos).** dash.cloudflare.com → Workers & Pages → Create → **Pages** tab → Import an existing Git repository → install the Cloudflare app on the Coach-Tools organization → pick the repo → Framework preset `None`, Build command empty, Build output directory `apps/bullpen` → Save and Deploy. Headers come from `apps/bullpen/_headers`.

### 2. Tell Supabase the app's address
Supabase dashboard → project **coach-tools** → **Authentication → URL Configuration**:
- **Site URL:** your app address (e.g. `https://coach-tools.vercel.app`)
- **Redirect URLs:** add `https://coach-tools.vercel.app/**`

### 3. Sign-up emails (important for other coaches)
Supabase's built-in email only delivers to people on your own Supabase team, a couple of messages per hour. Other coaches would never get a confirmation email. Two options:
- **For the beta (simplest):** Authentication → **Sign In / Providers → Email** → turn **off "Confirm email"**. Coaches can create an account and start right away. Password-reset emails still won't reach them, so you reset passwords for them from the Supabase dashboard (Authentication → Users).
- **Before a wider rollout:** add a free email service (Resend, Brevo, etc.) under Authentication → **Emails → SMTP Settings**, then turn "Confirm email" back on.

### 4. Charting devices (charting code)
Authentication → **Sign In / Providers** → turn on **"Allow anonymous sign-ins"**. Charting devices (bullpen iPad, a player's phone) use this so they don't need an email account. They can only chart pens after entering your team's charting code.

### 5. First use
1. Open the app address, **create your coach account**, then **create your team**.
2. **Roster**: add pitchers (first name required; last name, jersey, throws, grad year).
3. **Team & coaches → Invite a coach**: enter their email, copy the link, and text/email it to them. They open the link, create an account **with that same email**, and they're on the team.
4. **Bullpen iPad:** Team & coaches → **Charting devices** → choose a charting code (e.g. `Parkview26`; must be different from every other team's; capitals and spaces don't matter). On the iPad open the app in Safari, **Share → Add to Home Screen**, open it, tap **Chart a pen**, enter the code. It stays set up (once per device). The same works on a player's phone. Changing the code stops new devices; remove old ones from the list. 10 wrong codes in a row lock that device out for 15 minutes.

### Who can do what
| | Owner | Coach | Charting device (charting code) |
|---|---|---|---|
| Chart pens, undo, fix own pens | ✓ | ✓ | ✓ |
| See roster and all pens | ✓ | ✓ | ✓ |
| Edit roster | ✓ | ✓ | |
| Change pitcher / edit someone else's pen, delete pens | ✓ | ✓ | |
| Team settings (pitch types, defaults), invites, charting code, remove devices | ✓ | | |
| Pitcher pages (all pens, totals by date range) | ✓ | ✓ | |
| Share a pitcher's link with him | ✓ | ✓ | |

The database enforces these rules, not just the screens.

### Adding a whole roster at once
Roster › **Import players**. Copy the rows from a spreadsheet (with the header row) and paste them in, or choose a CSV file. It reads First/Last or one Name column, #, Throws (or B/T like "R/R"), Grad year (or Class of) and Pos; if there's no Throws column it uses RHP/LHP in the position. For a multi-season file it picks the newest season, and "Pitchers only" keeps players listed as P/RHP/LHP. You see a preview first; players already on the roster (same name) are skipped. Excel files: save as CSV or just copy and paste.

### Team look (colors + logo)
Team & coaches → **Team look** (owner): pick a top bar color and a button color, and upload a logo (it's shrunk on the device to a small picture). Text color flips to dark automatically on light team colors. It shows in the app, on charting devices (even on their sign-in screen) and on player link pages. "Back to the default colors" restores navy + orange.

### Pitchers, Pens, downloads and printing
- **Pitchers** (top button): every pitcher with his pen count and last pen; tap one for all his pens and totals. Adding, editing and importing players is behind **Edit roster** (coaches only).
- **Pens** (top button, or "See all pens" on home): every pen for the staff, filtered by Today / 7 / 30 / 90 days / dates and by pitcher, with totals.
- **Download spreadsheet** (Pens, a pitcher's page, or a pen summary): a CSV, one row per pitch, in inches (miss distance and direction, location), with the pen's notes; opens in Excel, Google Sheets or Numbers.
- **Print / PDF** (same places): the app makes a PDF, one Letter page per pen (plot, stats, pitch-type table, notes, every pitch). On an iPhone/iPad/Android it opens the share sheet (Print, Save to Files, Messages, AirDrop); on a computer it downloads the PDF. "Print today's pens" = Pens → Today → Print / PDF.

### App usage (admin)
**App usage** shows up only for the app's admin account(s) (listed in `private.app_admins`): on Team & coaches, or on the set-up-your-team screen for an admin account with no team. It lists every team with counts: coaches, charting devices, pitchers, pens (7 days / 30 days / total), pitches, last active, and the owner's email. Never other teams' players, pens or notes. To add an admin: `insert into private.app_admins (user_id) select id from auth.users where email = '…';` in the Supabase SQL editor (remove one with `delete from private.app_admins where user_id = (select id from auth.users where email = '…');`).

### Sharing pens with players
Roster → tap a pitcher → **Share with player → Create his link** → Copy and text it to him. The link (`/player.html?p=…`) shows **only his pens and their notes**, read-only, with no login, and updates as new pens are charted. Anyone who has the link can see that pitcher's pens; **Turn off link** stops it right away, and you can make a new one.

## How it works
- **Offline first.** Every pitch is saved on the device the moment it's logged. Pens upload when the device is online (automatically, and right away when a pen ends). The home screen shows "All synced" or how many pens are waiting. Records get their ids on the device, so a half-finished upload just finishes later, never duplicates.
- **Positions, not box numbers.** Landing spots are stored as zone coordinates (x 0–1 left→right in catcher's view, y 0–1 bottom→top, −1..2 allowed). Zone targets are stored as the **area** they cover. The 9-box / 5×5 grid is only how the screen draws it.
- **Privacy.** Each coach sees only his own teams' data (row-level security in the database). The key in `config.js` is the public key; it can't read anything without a signed-in coach on the team.

## Database
Supabase project `cypryodxjfxgfhqqcweq` (us-east-1). Migrations applied:
1. `bullpen_foundation`, 2. `move_team_helpers_private`, 3. `index_created_by_fkeys` (applied 2026-12-02 from an earlier session; their SQL isn't in this repo yet. The live database is the source of truth: `supabase db pull` with the Supabase CLI recreates them)
4. `20261202171225_bullpen_zone_targets.sql`, 5. `20261202175933_bullpen_charter_role.sql`, 6. `20261202195146_bullpen_player_links.sql`, 7. `20261202233000_bullpen_charter_pin.sql`, 8. `20261203000500_bullpen_team_brand.sql`, 9. `20261203014500_bullpen_charter_code.sql`, 10. `20261203220000_bullpen_player_notes.sql`, 11. `20261204163000_bullpen_admin_usage.sql`, 12. `20261204170000_bullpen_admin_demo_team.sql` (in `supabase/migrations/`)

`public.bullpen_player_view(link_token)` is intentionally callable without signing in (it's how player links work). It returns only one player's pens for a valid, not-turned-off link; the Supabase security advisor will list it, and that's expected.

Rules for new tables: prefix with the tool name, `team_id` on every row, RLS on, and explicit grants (automatic API grants are off for this project).

## Tests
```
node tests/bullpen/geometry.test.mjs                    # zone math matches the database
node tests/bullpen/importer.test.mjs                    # roster import reads spreadsheets/CSVs
node tests/bullpen/export.test.mjs                      # spreadsheet download
node tests/bullpen/pdf.test.mjs                         # pen report PDF
pip install playwright && playwright install chromium
python3 tests/bullpen/run_tests.py                       # 141 browser checks: phone + iPad, offline, invites, import, code charting, team look, pitcher page, player links
```
The browser tests swap the Supabase library for `tests/bullpen/supabase-mock.js`, a stand-in that follows the same rules as the real database, so they run with no internet.

## Known limits / next up
- Password reset needs custom SMTP (step 3).
- Supabase free projects pause after 7 days with no database activity: open the app at least weekly in the off-season, or add a daily keep-awake job.
