# Build rules for Coach Tools (read before changing anything)

Owner: a high school baseball coach (Parkview). Plain-language explanations; he is not a developer.
Requirements live in the claude.ai project "Parkview Team Hub": `claude/bullpen-app-spec.md`, `claude/bullpen-app-handoff.md`, `claude/tool-architecture.md`.

## Architecture
- Each tool is built standalone first, then lifted into the Parkview Team Hub. Keep a tool's screens and logic in `apps/<tool>/modules/<tool>/`; outside dependencies (current user, team, player list, look/settings) come in through the module's `deps`.
- **Bullpen is plain HTML/JS with no build step** (chosen 2026-12-02: packages can't be installed where it's being built). Don't add npm dependencies or a bundler without the coach's OK. Libraries load from a pinned CDN URL and are cached by `sw.js`.
- Hosting: Vercel Hobby, root directory `apps/bullpen`, no build, headers in `apps/bullpen/vercel.json`. Works because the repo is **public** (since 2026-12-02); a private org repo would need Vercel Pro, so if it goes private, switch to Cloudflare Pages (`apps/bullpen/_headers` is ready). Every push to `main` deploys to the live app, so test before pushing.
- **The repo is public:** never commit secrets, real player data, or personal details. Only the public anon key belongs in `config.js`.

## Data rules
- Store **positions and areas, never box numbers**: landing spots as zone coordinates (x 0–1 = zone left→right in catcher's view, y 0–1 = bottom→top, −1..2 allowed); zone targets as `intended_x_min/x_max/y_min/y_max`. The grid is display only.
- Local-first: write to IndexedDB first, upload in `js/sync.js`. Ids are created on the device (`crypto.randomUUID()`), uploads are upserts. Undo keeps a pitch's id. Upload order: players → team settings → deleted pens → pen rows → removed pitches → pitches.
- Hit/miss math in `modules/bullpen/geometry.js` must match the database view `bullpen_pitch_detail`.
- Every table: tool-name prefix, `team_id`, RLS on, explicit grants (auto-grants are OFF on this Supabase project). Run the Supabase security advisor after schema changes.
- Roles: owner + coach = staff (full team access); `charter` = charting device (bullpen iPad / player phone) that can only chart and fix pens it charted (`charted_by`). Charters join with the team's coach-chosen charting code (unique across teams, matched ignoring case/spaces): anonymous Supabase sign-in + `bullpen_charter_join(code, label)` (`bullpen_charter_access` has no API access; 10 wrong codes from one device = 15 min lock for that device, tracked in `bullpen_charter_attempts`). Email invites are coach-only. Anonymous users can't create teams. Enforced by RLS (`private.is_team_staff`, `private.charted_by_me`); the app hides the same buttons via `canEdit`/`canDelete`. Keep the stand-in database (`tests/bullpen/supabase-mock.js`) in step with any policy change.
- Player links: `bullpen_player_links` (staff-managed, one active per player) + `public.bullpen_player_view(token)` (security definer, callable by anon) returns ONLY that player's pens. It includes the pen notes (the coach wants players to see them, 2026-12-03); never add other players, `charted_by` or override flags. Player page is `player.html` + `js/player.js` (no manifest on purpose, so iOS home-screen keeps the link's code).
- App usage (admin): `private.app_admins` (no API access; seeded with the first team's creator, then moved by hand to the app owner's separate admin account, which has no team: App usage shows on the set-up-your-team screen for it) + `public.bullpen_is_admin()` and `public.bullpen_admin_usage()` (security definer, refuses non-admins). Per-team COUNTS only, plus the owner's email for contacting beta coaches; never add players, pitches, notes or results to it.
- Print / PDF: the app builds the PDF itself (`modules/bullpen/pdf.js`, no library) and hands it to the share sheet on phones/iPads (`navigator.share` with files) or downloads it elsewhere. Don't use `window.print()`: iPhone/iPad home-screen apps can't open the print dialog.
- Default look (navy `#1f4f8f` + orange `#c2562b`): no green (Parkview's rival color). Exception: selected target zones are light green. Teams can set their own colors + logo in `teams.settings.brand` (`js/brand.js`: colors become `--grass`/`--clay` with `--on-*` text colors picked for contrast and `--*-ink` for text use; logo is a ≤150 KB data URL, re-encoded on the device, DB check `teams_brand_logo_size`). Use `var(--grass-ink, var(--grass))` when a team color is used as text.

## Before pushing
- `node tests/bullpen/geometry.test.mjs`, `node tests/bullpen/importer.test.mjs`, `node tests/bullpen/export.test.mjs`, `node tests/bullpen/pdf.test.mjs` and `python3 tests/bullpen/run_tests.py` must pass.
- If you add files the app needs offline, add them to `SHELL` in `sw.js` and bump `VERSION`.
- Never commit secrets: only the public anon key belongs in `config.js`. No real names or emails in tests or docs.
