"""End-to-end test of the Bullpen app against the Supabase test double.
Serves apps/bullpen on localhost, swaps the Supabase CDN library for the mock,
and walks through a coach's day: sign up, team, roster, chart (zone + spot), offline
pen with undo, reload offline, sync on reconnect, wrong pitcher, delete, invite a
second coach on another device."""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', 'apps', 'bullpen'))
PORT = 8765
BASE = f'http://localhost:{PORT}'
MOCK = open(os.path.join(HERE, 'supabase-mock.js')).read()
SHOTS = os.environ.get('SHOTS', '/tmp/bullpen-shots')
os.makedirs(SHOTS, exist_ok=True)
results = []

def opn(pg):  # Team & coaches rows are collapsed; open them all
    pg.evaluate("document.querySelectorAll('#vTeam details').forEach(d => d.open = true)")

def check(cond, msg):
    results.append((bool(cond), msg))
    print(('PASS ' if cond else 'FAIL ') + msg, flush=True)

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)

def setup(ctx):
    ctx.route('https://cdn.jsdelivr.net/**', lambda r: r.fulfill(status=200, content_type='application/javascript', body=MOCK))
    ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/css', body=''))
    ctx.route('https://fonts.gstatic.com/**', lambda r: r.abort())

def inch(page, x, y, svg='#zone'):
    # inches -> screen point on the charting SVG (catcher's view)
    return page.evaluate(f"""(()=>{{const s=document.querySelector('{svg}'),pt=s.createSVGPoint();pt.x={175 + x * 350 / 48};pt.y={round(60 * 350 / 48) - y * 350 / 48};const r=pt.matrixTransform(s.getScreenCTM());return [r.x,r.y]}})()""")

def tap(page, x, y): page.mouse.click(*inch(page, x, y))

def drag(page, a, b):
    p, q = inch(page, *a), inch(page, *b)
    page.mouse.move(*p); page.mouse.down(); page.mouse.move(*q, steps=8); page.mouse.up()

def mockdb(page): return page.evaluate("JSON.parse(localStorage.getItem('mockdb'))")

errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width': 390, 'height': 700}, has_touch=True, is_mobile=True, service_workers='allow')
    setup(ctx)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and errors.append('console: ' + m.text))
    page.goto(BASE + '/')
    page.wait_for_selector('#vLogin:not(.hide)')
    check(page.inner_text('#lHead') == 'Coach sign in', 'opens on coach sign-in')

    # --- sign up + team
    page.click('#lSwap'); page.fill('#lEmail', 'coach@parkview.test'); page.fill('#lPass', 'password123'); page.click('#lGo')
    page.wait_for_selector('#vTeamNew:not(.hide)')
    check(True, 'new coach is asked to set up a team')
    page.fill('#tName', 'Parkview Baseball'); page.fill('#tSchool', 'Parkview HS'); page.click('#tForm button[type=submit]')
    page.wait_for_selector('#vHome:not(.hide)')
    check(page.inner_text('#hTitle') == 'Parkview Baseball', 'team name in the top bar')
    check(page.is_visible('#noPlayers'), 'home asks to add pitchers when roster is empty')
    page.screenshot(path=f'{SHOTS}/01-home-empty.png')

    # --- roster
    page.click('#toRoster2')
    for first, last, num, hand, grad in [('Jake', 'Miller', '21', 'R', '2027'), ('Sam', 'Lee', '8', 'L', '2028')]:
        page.fill('#pFirst', first); page.fill('#pLast', last); page.fill('#pNum', num); page.select_option('#pThrows', hand); page.fill('#pGrad', grad)
        page.click('#pSave')
    page.fill('#pFirst', ''); page.click('#pSave')
    check('First name is required' in page.inner_text('#pErr'), 'roster form requires a first name')
    page.wait_for_timeout(1500)
    db = mockdb(page)
    check(len(db['players']) == 2, f"2 pitchers uploaded to the database (got {len(db['players'])})")
    page.screenshot(path=f'{SHOTS}/02-roster.png')

    # --- bulk import: paste from a spreadsheet, then a multi-season CSV file
    page.click('#toImport'); page.wait_for_selector('#vImport:not(.hide)')
    page.fill('#imText', 'First\tLast\t#\tThrows\tGrad\nJake\tMiller\t21\tR\t2027\nTy\tNoel\t5\tL\t2027\nMax\tReyes\t30\t\t2029')
    page.wait_for_selector('#imPrev:not(.hide)')
    check(page.inner_text('#imCount') == '2 to add · 1 already on your roster', f"paste preview counts new and existing ({page.inner_text('#imCount')!r})")
    check(page.locator('#imRows .hand.check').count() == 1, 'missing throwing hand is flagged to check')
    page.click('#imRows .hand.check')
    check(page.locator('#imRows .hand.check').count() == 0 and 'L' in page.inner_text('#imRows tr:nth-child(3)'), 'tapping R/L switches the hand')
    page.screenshot(path=f'{SHOTS}/02b-import-preview.png', full_page=True)
    page.click('#imGo'); page.wait_for_selector('#vRoster:not(.hide)')
    check('Added 2 players' in page.inner_text('#rosterMsg'), 'import returns to roster with a confirmation')
    page.wait_for_timeout(1500)
    db = mockdb(page); mx = [x for x in db['players'] if x['first_name'] == 'Max']
    check(len(db['players']) == 4 and mx and mx[0]['throws'] == 'L' and mx[0]['grad_year'] == 2029 and mx[0]['jersey'] == '30', f"imported players uploaded ({len(db['players'])} in database)")
    csv = ('Year,Team,#,Player,Class of,Grade,Ht (in),Wt,B/T,Pos,Name on roster\n'
           '2025,JV,4,Tom Ash,2027,10,,,R/R,OF/RHP,Tom Ash\n2026,Varsity,4,Tom Ash,2027,11,,,R/R,OF/RHP,Tom Ash\n'
           '2026,Varsity,9,Ray Cole,2028,10,,,L/L,LHP/1B,Ray Cole\n2026,Varsity,12,Ben Dale,2026,12,,,R/R,SS,Ben Dale\n'
           '2025,Varsity,7,Old Timer,2025,12,,,R/R,RHP,Old Timer\n')
    page.click('#toImport'); page.wait_for_selector('#vImport:not(.hide)')
    page.set_input_files('#imFile', files=[{'name': 'roster.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()}])
    page.wait_for_selector('#imPrev:not(.hide)')
    check(page.input_value('#imYear') == '2026' and page.is_visible('#imPitchRow'), 'multi-season file picks the newest season and offers Pitchers only')
    names = page.inner_text('#imRows')
    check('Tom Ash' in names and 'Ray Cole' in names and 'Ben Dale' not in names and 'Old Timer' not in names, 'only 2026 pitchers listed')
    page.uncheck('#imPitch')
    check('Ben Dale' in page.inner_text('#imRows'), 'Pitchers only off shows position players too')
    page.check('#imPitch'); page.click('#imGo'); page.wait_for_selector('#vRoster:not(.hide)'); page.wait_for_timeout(1500)
    db = mockdb(page)
    check(len(db['players']) == 6 and any(x['first_name'] == 'Ray' and x['throws'] == 'L' for x in db['players']), f"CSV import adds 2 more ({len(db['players'])} total)")
    page.click('#vRoster [data-home]')

    # --- chart a zone-target pen
    page.select_option('#pSel', label='#21 Jake Miller (RHP, 2027)')
    check(page.inner_text('#start') == 'Start pen: #21 Jake Miller', 'start button names the pitcher')
    page.click('#start'); page.wait_for_selector('#vChart:not(.hide)')
    check('#21 Jake Miller' in page.inner_text('#hTitle'), 'pitcher name is the big title while charting')
    check(page.inner_text('#pr') == 'Tap or drag a target', 'prompt asks for target')
    drag(page, (-6, 22), (6, 22))                       # bottom 3 boxes
    tap(page, 2, 20)                                     # landed low, in zone
    check(page.inner_text('#miss').startswith('Target\nHit'), 'side panel shows Hit for a pitch in the target zone')
    check(page.is_disabled('#log'), 'Log stays disabled until a pitch type is picked')
    page.click('#veloRow button[data-v]:nth-child(4)'); page.click('#types button[data-t=FB]')
    log_label = page.inner_text('#log'); check(log_label.startswith('Log FB'), f'Log button names the pitch ({log_label})')
    page.click('#log')
    check(page.locator('#types button[aria-pressed=true]').count() == 0, 'pitch type unselects after logging')
    check(page.is_visible('#missU'), 'Undo appears in the side panel after logging')
    # real finger taps right after a zone drag (iPhone Safari used to drop the first one)
    cdp = ctx.new_cdp_session(page)
    def touch(pts):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': pts[0][0], 'y': pts[0][1]}]})
        for q in pts[1:]: cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': q[0], 'y': q[1]}]})
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); page.wait_for_timeout(150)
    def mid(sel): b = page.locator(sel).bounding_box(); return (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
    a, b = inch(page, -6, 36), inch(page, 6, 26)
    touch([a] + [(a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8) for k in range(1, 9)])
    touch([mid('#types button[data-t=SL]')])
    check(page.get_attribute('#types button[data-t=SL]', 'aria-pressed') == 'true', 'one finger tap picks the pitch type right after dragging a target')
    touch([mid('#veloRow button[data-v]:nth-child(3)')]); on = page.locator('#veloRow button[aria-pressed=true]').count()
    touch([mid('#veloRow button[data-v]:nth-child(3)')]); off = page.locator('#veloRow button[aria-pressed=true]').count()
    check(on == 1 and off == 0, 'each finger tap on a velo counts once (on, then off)')
    touch([mid('#swap')]); cdp.detach()
    # pitch 2: reuse target, miss high
    page.click('#swap'); tap(page, 0, 30); page.click('#types button[data-t=FB]'); page.click('#log')
    # pitch 3: single box "bury it" curveball
    tap(page, 0, 14); tap(page, 1, 16); page.click('#types button[data-t=CB]'); page.click('#log')
    page.wait_for_timeout(400)
    page.screenshot(path=f'{SHOTS}/03-charting-phone.png')
    # add a custom pitch type
    page.click('#types .add'); page.fill('#newT', 'kn'); page.click('#newOk')
    check(page.locator('#types button[data-t=KN]').count() == 1, 'custom pitch type added with +')
    page.click('#swap')  # clear selection state isn't needed; just make sure nothing breaks
    # notes from the charting screen
    page.click('#notesBtn'); page.wait_for_selector('#nSheet:not(.hide)')
    page.fill('#nText', 'Lost arm slot late.\nWork on staying tall with the slider.'); page.click('#nSave')
    check(page.is_hidden('#nSheet') and page.inner_text('#notesBtn') == 'Notes ✓', 'notes saved from the charting screen')
    page.click('#end'); check(page.inner_text('#end') == 'Tap to end', 'End pen needs a second tap'); page.click('#end')
    page.wait_for_selector('#vSum:not(.hide)')
    check(page.evaluate("getComputedStyle(document.getElementById('sZone')).touchAction") != 'none', 'summary zone lets a swipe scroll the page')
    check(page.evaluate("getComputedStyle(document.getElementById('zone')).touchAction") == 'none', 'charting zone still ignores swipes')
    check(page.inner_text('#sNotesTx').startswith('Lost arm slot late.') and page.is_visible('#sNotesEdit'), 'pen summary shows the notes with Edit')
    page.click('#sNotesEdit'); page.fill('#nText', page.input_value('#nText') + ' Good FB command.'); page.click('#nSave')
    check('Good FB command.' in page.inner_text('#sNotesTx'), 'notes can be edited from the summary')
    stats_text = page.inner_text('#sStats')
    check('3\nPitches' in stats_text and '67%\nHit %' in stats_text, f'summary: 3 pitches, 67% hit ({stats_text!r})')
    page.screenshot(path=f'{SHOTS}/04-summary.png')
    page.click('#hDone'); page.wait_for_timeout(2500)
    db = mockdb(page)
    ps = sorted([p for p in db['bullpen_pitches']], key=lambda p: p['seq'])
    check(len(db['bullpen_sessions']) == 1 and len(ps) == 3, f'pen + 3 pitches uploaded (sessions={len(db["bullpen_sessions"])}, pitches={len(ps)})')
    if len(ps) == 3:
        check([ps[0]['intended_x_min'], ps[0]['intended_x_max'], ps[0]['intended_y_min'], ps[0]['intended_y_max']] == [0, 1, 0, 0.3333], f'bottom-3 target stored as zone area {ps[0]["intended_x_min"]},{ps[0]["intended_x_max"]},{ps[0]["intended_y_min"]},{ps[0]["intended_y_max"]}')
        check(ps[2]['intended_y_min'] == -1 and ps[2]['intended_y_max'] == 0, 'bury-it target stored as y -1..0')
        check(abs(ps[0]['actual_x'] - (2 + 8.5) / 17) < 0.02 and abs(ps[0]['actual_y'] - (20 - 18) / 24) < 0.02, f'landing stored in zone coordinates ({ps[0]["actual_x"]}, {ps[0]["actual_y"]})')
        check(ps[0]['velo'] == 75 and ps[0]['result'] == 'Strike', f"velo + result saved ({ps[0]['velo']}, {ps[0]['result']})")
        check(ps[1]['intended_x_min'] == 0 and ps[1]['intended_y_max'] == 0.3333, 'reused target saved on pitch 2')
    check(db['teams'][0]['settings']['pitch_types'][-1]['code'] == 'KN', 'owner custom pitch type saved to team settings')
    check('All synced' in page.inner_text('#syncText'), f"status shows All synced ({page.inner_text('#syncText')})")

    # --- offline pen with undo, then reload while offline
    ctx.set_offline(True); page.wait_for_timeout(300)
    check('Offline' in page.inner_text('#syncText'), 'status shows Offline')
    page.select_option('#pSel', label='#8 Sam Lee (LHP, 2028)')
    page.click('#oTm button[data-m=spot]')
    page.click('#start'); page.wait_for_selector('#vChart:not(.hide)')
    tap(page, -4, 30); tap(page, -3, 26); page.click('#types button[data-t=CH]'); page.click('#log')
    tap(page, 4, 22); tap(page, 5, 21); page.click('#types button[data-t=SL]'); page.click('#log')
    page.click('#undo')                                   # bring pitch 2 back
    check(page.inner_text('#log').startswith('Log SL'), 'Undo brings the pitch back to edit')
    drag(page, (5, 21), (2, 24))                           # move the landing spot
    page.click('#log')
    tap(page, 0, 30); tap(page, 0, 31); page.click('#call')   # override to ball
    page.click('#types button[data-t=FB]'); page.click('#log')
    page.wait_for_timeout(300)
    page.reload(); page.wait_for_selector('#vChart:not(.hide)', timeout=10000)
    check(True, 'app reopens offline (service worker) and resumes the pen in progress')
    check('3 P' in page.inner_text('#hmeta'), f"pen in progress kept its 3 pitches after offline reload ({page.inner_text('#hmeta')!r})")
    page.click('#end'); page.click('#end'); page.wait_for_selector('#vSum:not(.hide)')
    # wrong pitcher fix on the summary
    page.click('#sWho'); page.click('#shL button:has-text("Sam Lee")')
    who = page.inner_text('#sTitle'); check(who == '#8 Sam Lee', f'pitcher change applied ({who})')
    page.click('#hDone'); page.wait_for_timeout(300)
    check('pen' in page.inner_text('#syncText') and 'Offline' in page.inner_text('#syncText'), f"offline status counts the waiting pen ({page.inner_text('#syncText')})")
    check(len(mockdb(page)['bullpen_sessions']) == 1, 'nothing uploaded while offline')
    page.screenshot(path=f'{SHOTS}/05-home-offline.png')
    ctx.set_offline(False); page.wait_for_timeout(3000)
    db = mockdb(page)
    s2 = [s for s in db['bullpen_sessions'] if s['target_mode'] == 'spot']
    check(len(s2) == 1, 'offline pen uploaded after reconnecting')
    if s2:
        p2 = sorted([p for p in db['bullpen_pitches'] if p['session_id'] == s2[0]['id']], key=lambda p: p['seq'])
        check(len(p2) == 3 and [p['seq'] for p in p2] == [1, 2, 3], f'offline pen has pitches 1-3 with no duplicates ({[p["seq"] for p in p2]})')
        check(p2[2]['result'] == 'Ball' and p2[2]['result_overridden'] is True, 'strike/ball override saved')
        check(abs(p2[1]['actual_x'] - (2 + 8.5) / 17) < 0.03, 'undo + moved pitch saved at the new spot')
    check('All synced' in page.inner_text('#syncText'), f"status back to All synced ({page.inner_text('#syncText')})")

    # --- delete a pen
    page.click('#hist button:nth-child(1)'); page.click('#sDel'); page.click('#sDel'); page.wait_for_timeout(2500)
    check(len(mockdb(page)['bullpen_sessions']) == 1, 'deleted pen removed from the database')

    # --- invite a second coach
    page.click('#toTeam'); opn(page); page.fill('#iEmail', 'pitching@parkview.test'); page.click('#iForm button[type=submit]')
    page.wait_for_selector('.invite')
    link = page.inner_text('.invite')
    check('/?invite=' in link, 'invite link created')
    page.screenshot(path=f'{SHOTS}/06-team.png')
    seed = json.dumps(json.dumps(mockdb(page)))

    # second device: iPad
    ctx2 = browser.new_context(viewport={'width': 820, 'height': 1180}, has_touch=True, is_mobile=True)
    setup(ctx2)
    ctx2.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('mockdb',{seed});sessionStorage.setItem('seeded','1')}}")
    p2 = ctx2.new_page(); p2.on('pageerror', lambda e: errors.append('ipad: ' + str(e)))
    p2.goto(link.replace('http://localhost:' + str(PORT), BASE))
    p2.wait_for_selector('#vLogin:not(.hide)')
    p2.click('#lSwap'); p2.fill('#lEmail', 'pitching@parkview.test'); p2.fill('#lPass', 'password123'); p2.click('#lGo')
    p2.wait_for_selector('#vHome:not(.hide)'); p2.wait_for_timeout(2000)
    check(p2.inner_text('#hTitle') == 'Parkview Baseball', 'invited coach joins the team')
    check(p2.locator('#hist button').count() == 1, f"invited coach sees the team's pens ({p2.locator('#hist button').count()})")
    check(p2.is_hidden('#oDRow'), 'non-owner does not get "save as team default"')
    p2.select_option('#pSel', label='#21 Jake Miller (RHP, 2027)'); p2.click('#start'); p2.wait_for_selector('#vChart:not(.hide)')
    p2.mouse.click(*inch(p2, -3, 34)); p2.mouse.click(*inch(p2, -2, 33)); p2.click('#types button[data-t=FB]')
    p2.wait_for_timeout(400); p2.screenshot(path=f'{SHOTS}/07-charting-ipad.png')
    p2.click('#log')
    # check layout fits the screen on both sizes
    for pg, name, h in [(p2, 'iPad', 1180)]:
        bottom = pg.evaluate("document.getElementById('log').getBoundingClientRect().bottom")
        check(bottom <= h, f'{name}: Log button visible without scrolling ({bottom:.0f} <= {h})')
    ctx2.close()

    # --- pitcher page: all pens + totals for a date range
    page.goto(BASE + '/'); page.wait_for_selector('#vHome:not(.hide)')
    page.click('#toRoster'); page.wait_for_selector('#vRoster:not(.hide)')
    page.click('#plist button:has-text("Jake Miller")'); page.wait_for_selector('#vPitcher:not(.hide)')
    dbp = mockdb(page); jake = [x for x in dbp['players'] if x['first_name'] == 'Jake'][0]
    jpens = [x for x in dbp['bullpen_sessions'] if x['player_id'] == jake['id']]
    jpitches = [q for q in dbp['bullpen_pitches'] if q['session_id'] in {x['id'] for x in jpens}]
    check(page.inner_text('#anTitle') == '#21 Jake Miller', 'roster tap opens the pitcher page')
    check(page.locator('#anPens button').count() == len(jpens) and len(jpens) >= 1, f'pitcher page lists all his pens ({page.locator("#anPens button").count()} vs {len(jpens)} in database)')
    st_txt = page.inner_text('#anStats')
    check(f'{len(jpitches)}\nPitches' in st_txt, f'totals count every pitch across pens ({st_txt!r}, expected {len(jpitches)})')
    check(page.locator('#anTab tr').count() >= 2, 'per pitch type table shows')
    page.click('#anRange button[data-r="7"]')
    check(page.locator('#anPens button').count() == len(jpens), 'Last 7 days includes today\'s pens')
    page.fill('#anFrom', '2030-01-01'); page.dispatch_event('#anFrom', 'change')
    check('No pens in this date range' in page.inner_text('#anPens') and '0\nPens' in page.inner_text('#anStats'), 'custom date range with no pens shows zero')
    page.click('#anRange button[data-r="all"]')
    check(page.evaluate("getComputedStyle(document.getElementById('anZone')).touchAction") != 'none', 'pitcher page plot lets a swipe scroll the page')
    check('Lost arm slot late.' in page.inner_text('#anPens'), 'pen list shows the first line of the notes')
    page.wait_for_timeout(1200)
    check(any((x.get('notes') or '').startswith('Lost arm slot') for x in mockdb(page)['bullpen_sessions']), 'notes uploaded with the pen')
    page.screenshot(path=f'{SHOTS}/09-pitcher-page.png', full_page=True)
    page.click('#anPens button:nth-child(1)'); page.wait_for_selector('#vSum:not(.hide)')
    page.click('#hDone'); page.wait_for_selector('#vPitcher:not(.hide)')
    check(True, 'Done on a pen summary returns to the pitcher page')
    page.click('#anEdit'); page.wait_for_selector('#vRoster:not(.hide)')
    check(page.input_value('#pFirst') == 'Jake' and page.inner_text('#pfHead') == 'Edit pitcher', 'Edit pitcher opens the roster editor for him')
    page.click('#pCancel')
    page.click('#plist button:has-text("Jake Miller")'); page.wait_for_selector('#vPitcher:not(.hide)'); page.click('#hDone')
    page.wait_for_selector('#vRoster:not(.hide)'); check(True, 'Done on the pitcher page returns to the roster')

    # --- Pitchers / Pens / downloads / printing
    page.goto(BASE + '/'); page.wait_for_selector('#vHome:not(.hide)')
    check(page.inner_text('#toRoster') == 'Pitchers' and page.is_visible('#toPens'), 'top buttons read Pitchers / Pens / Team & coaches')
    check(page.locator('#hist button').count() <= 5 and page.is_visible('#histMore'), 'home shows only recent pens, with See all pens')
    page.click('#toRoster'); page.wait_for_selector('#vRoster:not(.hide)')
    check(page.is_hidden('#rEditCard') and page.is_visible('#rEdit') and page.locator('#plist button').count() >= 2, 'Pitchers opens to the list; adding/editing is behind Edit roster')
    check('last ' in page.inner_text('#plist'), 'pitcher list shows each pitcher\'s last pen date')
    page.click('#rEdit'); check(page.is_visible('#pForm'), 'Edit roster shows the add-pitcher form and import'); page.click('#rDone')
    check(page.is_hidden('#rEditCard'), 'Done editing hides it again')
    page.click('#vRoster [data-home]'); page.click('#histMore'); page.wait_for_selector('#vPens:not(.hide)')
    allp = [x for x in mockdb(page)['bullpen_sessions']]
    check(page.inner_text('#pnHead') == f'Pens ({len(allp)})', f"See all pens opens Pens with this week's pens ({page.inner_text('#pnHead')})")
    page.select_option('#pnWho', label='#21 Jake Miller')
    check(page.locator('#pnList button').count() == len(jpens), 'pitcher filter on Pens')
    with page.expect_download() as dl: page.click('#pnCsv')
    d = dl.value; import csv as _csv; rows = list(_csv.reader(open(d.path(), encoding='utf-8-sig', newline='')))
    check(d.suggested_filename.startswith('bullpen-jake-miller-') and d.suggested_filename.endswith('.csv') and len(rows) - 1 == len(jpitches) and rows[0][8] == 'Strike/Ball', f'Download spreadsheet: one row per pitch ({d.suggested_filename})')
    with page.expect_download() as dlp: page.click('#pnPrint')
    pdfb = open(dlp.value.path(), 'rb').read()
    check(dlp.value.suggested_filename.endswith('.pdf') and pdfb.startswith(b'%PDF') and pdfb.count(b'/Type /Page ') == len(jpens) and b'Jake Miller' in pdfb, f'Print / PDF makes a real PDF, one page per pen ({dlp.value.suggested_filename})')
    check('Downloaded a PDF' in page.inner_text('#pnMsg'), 'says the PDF was downloaded')
    page.select_option('#pnWho', value=''); page.click('#pnList button:nth-child(1)'); page.wait_for_selector('#vSum:not(.hide)')
    with page.expect_download() as dls: page.click('#sPrint')
    check(open(dls.value.path(), 'rb').read().count(b'/Type /Page ') == 1, 'a single pen makes a one-page PDF from its summary')
    with page.expect_download() as dl2: page.click('#sCsv')
    check(dl2.value.suggested_filename.endswith('.csv'), 'a single pen downloads from its summary')
    page.click('#hDone'); page.wait_for_selector('#vPens:not(.hide)'); check(True, 'Done on a pen goes back to Pens')
    page.click('#hDone'); page.wait_for_selector('#vHome:not(.hide)')

    # --- share link: player sees all of his pens, no login
    page.goto(BASE + '/'); page.wait_for_selector('#vHome:not(.hide)')
    page.click('#toRoster'); page.click('#plist button:has-text("Jake Miller")'); page.wait_for_selector('#vPitcher:not(.hide)')
    page.wait_for_selector('#anShareMake')
    check(page.is_visible('#anShare'), 'coach sees Share with player on the pitcher page')
    page.click('#anShareMake'); page.wait_for_selector('#anShareUrl')
    plink = page.inner_text('#anShareUrl')
    check('/player.html?p=' in plink, f'player link created ({plink[-50:]})')
    seed4 = json.dumps(json.dumps(mockdb(page)))
    ctx4 = browser.new_context(viewport={'width': 390, 'height': 760}, has_touch=True, is_mobile=True)
    setup(ctx4)
    ctx4.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('mockdb',{seed4});sessionStorage.setItem('seeded','1')}}")
    p4 = ctx4.new_page(); p4.on('pageerror', lambda e: errors.append('player: ' + str(e)))
    p4.goto(plink); p4.wait_for_selector('#vPitcher:not(.hide)')
    check(p4.inner_text('#anTitle') == '#21 Jake Miller' and p4.inner_text('#hTitle') == 'Parkview Baseball', 'player opens the link with no login and sees his page')
    check(p4.locator('#anPens button').count() == len(jpens), f'player sees all of his pens ({p4.locator("#anPens button").count()})')
    check(p4.is_hidden('#anEdit') and p4.is_hidden('#anShare') and p4.locator('#hDone').count() == 0, 'player view has no Edit, Share or Done')
    p4.click('#anPens button:nth-child(1)'); p4.wait_for_selector('#vSum:not(.hide)')
    check(p4.is_hidden('#sWho') and p4.is_hidden('#sDel'), 'player cannot change or delete a pen')
    p4.click('#hDone'); p4.wait_for_selector('#vPitcher:not(.hide)')
    check('Lost arm slot late.' in p4.inner_text('#anPens'), 'player link shows the notes line in his pen list')
    nb = p4.locator('#anPens button:has-text("Lost arm slot")'); nb.first.click(); p4.wait_for_selector('#vSum:not(.hide)')
    check('Good FB command.' in p4.inner_text('#sNotesTx') and p4.is_hidden('#sNotesEdit'), 'player sees the pen notes, read-only')
    p4.click('#hDone'); p4.wait_for_selector('#vPitcher:not(.hide)')
    others = p4.evaluate("document.body.innerText.includes('Sam Lee')")
    check(not others, 'player view shows no other pitchers')
    p4.screenshot(path=f'{SHOTS}/10-player-view.png', full_page=True)
    # coach turns the link off
    page.click('#anShareOff'); page.click('#anShareOff'); page.wait_for_selector('#anShareMake')
    seed5 = mockdb(page)
    p4.evaluate(f"localStorage.setItem('mockdb', {json.dumps(json.dumps(seed5))})")
    p4.reload(); p4.wait_for_selector('text=This link isn\'t working')
    check(True, 'turned-off link stops working')
    ctx4.close()
    page.click('#hDone')

    # --- charting device: coach-chosen charting code (no email account)
    page.goto(BASE + '/'); page.wait_for_selector('#vHome:not(.hide)')
    page.click('#toTeam'); opn(page); page.wait_for_selector('#pinForm:not(.hide)')
    check(page.locator('#iRole').count() == 0 and page.inner_text('#inviteCard summary').startswith('Coaches'), 'invites are coach-only (no email charter option)')
    check(page.inner_text('#pinVal') == 'Off' and page.input_value('#pinNew').startswith('Parkview'), f"charting code starts off, with a suggested code ({page.input_value('#pinNew')})")
    page.fill('#pinNew', 'ab'); page.click('#pinSave')
    check('4 to 30' in page.inner_text('#pinErr'), 'too-short code is refused')
    page.fill('#pinNew', 'Parkview26'); page.click('#pinSave'); page.wait_for_selector('#pinCode')
    tcode = page.inner_text('#pinCode')
    check(tcode == 'Parkview26', f'owner sees the charting code ({tcode})')
    page.screenshot(path=f'{SHOTS}/11-team-pin.png', full_page=True)
    seed3 = json.dumps(json.dumps(mockdb(page)))
    ctx3 = browser.new_context(viewport={'width': 820, 'height': 1180}, has_touch=True, is_mobile=True)
    setup(ctx3)
    ctx3.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('mockdb',{seed3});sessionStorage.setItem('seeded','1')}}")
    p3 = ctx3.new_page(); p3.on('pageerror', lambda e: errors.append('charter: ' + str(e)))
    p3.goto(BASE + '/'); p3.wait_for_selector('#vLogin:not(.hide)')
    check(p3.is_visible('#lChart'), 'sign-in screen has a Chart a pen button')
    p3.click('#lChart'); p3.wait_for_selector('#vPin:not(.hide)')
    check(p3.locator('#kPin').count() == 0, 'no PIN box, just the code')
    p3.fill('#kCode', 'Parkveiw26'); p3.click('#kGo'); p3.wait_for_timeout(400)
    check("doesn't match a team" in p3.inner_text('#kErr'), f"misspelled code is refused ({p3.inner_text('#kErr')!r})")
    p3.screenshot(path=f'{SHOTS}/12-pin-entry.png')
    p3.fill('#kCode', 'parkview 26'); p3.fill('#kName', 'Bullpen iPad'); p3.click('#kGo')
    p3.wait_for_selector('#vHome:not(.hide)'); p3.wait_for_timeout(1500)
    check(True, 'charting code opens the team (lowercase, with a space)')
    p3.reload(); p3.wait_for_selector('#vHome:not(.hide)')
    check(True, 'charting device stays signed in (code once per device)')
    # chart a pen with undo
    p3.select_option('#pSel', label='#8 Sam Lee (LHP, 2028)'); p3.click('#start'); p3.wait_for_selector('#vChart:not(.hide)')
    for (tx, ty), (ax, ay), t in [((0, 22), (1, 21), 'FB'), ((-5, 30), (-4, 28), 'CH')]:
        p3.mouse.click(*inch(p3, tx, ty)); p3.mouse.click(*inch(p3, ax, ay)); p3.click(f'#types button[data-t={t}]'); p3.click('#log')
    p3.click('#undo'); p3.click('#log')
    p3.click('#end'); p3.click('#end'); p3.wait_for_selector('#vSum:not(.hide)')
    check(p3.is_visible('#sWho') and p3.is_hidden('#sDel'), 'charter: own pen can change pitcher, cannot delete')
    p3.click('#hDone'); p3.wait_for_timeout(2500)
    check('All synced' in p3.inner_text('#syncText'), f"charter: pen uploads ({p3.inner_text('#syncText')})")
    db3 = mockdb(p3)
    mine = [x for x in db3['bullpen_sessions'] if x['player_id'] and x['charted_by'] != db3['teams'][0]['created_by']]
    check(len(mine) == 1 and len([q for q in db3['bullpen_pitches'] if q['session_id'] == mine[0]['id']]) == 2, 'charter: pen + 2 pitches saved to the database')
    # a coach's pen: read-only for the charter
    owner_pen = [b for b in p3.locator('#hist button').all() if 'Jake Miller' in b.inner_text()]
    if owner_pen:
        owner_pen[0].click(); p3.wait_for_selector('#vSum:not(.hide)')
        check(p3.is_hidden('#sWho') and p3.is_hidden('#sDel'), "charter: a coach's pen is view-only")
        p3.click('#hDone')
    else: check(False, "charter: sees the coach's pen in history")
    # the database itself refuses what the screens hide
    res = p3.evaluate("""async () => {
      const { createClient } = window.supabase; const c = createClient('x', 'y', { auth: { storageKey: 'bullpen-auth' } });
      const db = JSON.parse(localStorage.getItem('mockdb')); const team = db.teams[0].id;
      const coachPen = db.bullpen_sessions.find(s => s.charted_by === db.teams[0].created_by);
      const a = await c.from('players').insert({ id: crypto.randomUUID(), team_id: team, first_name: 'Sneaky' });
      const t = await c.from('teams').insert({ id: crypto.randomUUID(), name: 'Junk team' });
      await c.from('bullpen_sessions').delete().eq('id', coachPen.id);
      const after = JSON.parse(localStorage.getItem('mockdb'));
      return { playerBlocked: !!a.error, teamBlocked: !!t.error, penStillThere: after.bullpen_sessions.some(s => s.id === coachPen.id) };
    }""")
    check(res['playerBlocked'] and res['penStillThere'] and res['teamBlocked'], f'charter: database blocks roster edits, deleting a coach pen, and creating teams {res}')
    p3.click('#toRoster'); p3.wait_for_selector('#vRoster:not(.hide)')
    check(p3.locator('#plist button').count() >= 1 and p3.is_hidden('#rEdit') and p3.is_hidden('#rEditCard'), 'charting device can browse Pitchers but not edit the roster')
    p3.click('#vRoster [data-home]'); p3.click('#toPens'); p3.wait_for_selector('#vPens:not(.hide)')
    check(p3.locator('#pnList button').count() >= 1, 'charting device can see Pens'); p3.click('#hDone'); p3.wait_for_selector('#vHome:not(.hide)')
    p3.click('#toTeam'); opn(p3); p3.wait_for_selector('#vTeam:not(.hide)')
    check(p3.is_visible('#devChartNote') and p3.is_hidden('#pinCard') and p3.is_hidden('#inviteCard') and p3.is_hidden('#adminCard'), 'charting device: no PIN or invite cards, sign-out warning shown')
    # owner sees the device and removes it; the device is sent back to the PIN screen
    page.evaluate(f"localStorage.setItem('mockdb', {json.dumps(json.dumps(mockdb(p3)))})")
    page.click('#vTeam [data-home]'); page.click('#toTeam'); opn(page); page.wait_for_selector('#pinDevs .devs')
    check('Bullpen iPad' in page.inner_text('#pinDevs'), 'owner sees the charting device by name')
    page.click('#pinDevs [data-rm]'); page.click('#pinDevs [data-rm]'); page.wait_for_timeout(300)
    check('No devices set up yet' in page.inner_text('#pinDevs'), 'owner removed the device')
    p3.evaluate(f"localStorage.setItem('mockdb', {json.dumps(json.dumps(mockdb(page)))})")
    p3.reload(); p3.wait_for_selector('#vPin:not(.hide)')
    check('removed from the team' in p3.inner_text('#kErr') and p3.input_value('#kCode') == 'parkview 26', 'removed device goes back to the code screen (code remembered)')
    for i in range(10): p3.fill('#kCode', f'wrong{i}'); p3.click('#kGo'); p3.wait_for_timeout(200)
    check('Too many wrong codes' in p3.inner_text('#kErr'), 'ten wrong codes lock this device for a while')
    p3.fill('#kCode', 'Parkview26'); p3.click('#kGo'); p3.wait_for_timeout(250)
    check('Too many wrong codes' in p3.inner_text('#kErr'), 'right code still refused while this device is locked')
    ctx3.close()
    # turning charting devices off: no new devices
    page.click('#pinOff'); page.click('#pinOff'); page.wait_for_selector('#pinVal:text-is("Off")')
    ctx6 = browser.new_context(viewport={'width': 390, 'height': 760}, has_touch=True, is_mobile=True)
    setup(ctx6); seed6 = json.dumps(json.dumps(mockdb(page)))
    ctx6.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('mockdb',{seed6});sessionStorage.setItem('seeded','1')}}")
    p6 = ctx6.new_page(); p6.goto(BASE + '/'); p6.wait_for_selector('#vLogin:not(.hide)')
    p6.click('#lChart'); p6.fill('#kCode', tcode); p6.click('#kGo'); p6.wait_for_timeout(400)
    check("doesn't match a team" in p6.inner_text('#kErr'), 'with charting turned off the code no longer works')
    p6.click('#kBack'); p6.wait_for_selector('#vLogin:not(.hide)')
    check(p6.evaluate("!localStorage.getItem('bullpen-auth')"), 'backing out of the PIN screen signs the device out')
    ctx6.close()

    # --- app usage: only the app admin (first team's creator) sees it
    page.wait_for_selector('#adminCard:not(.hide)', timeout=5000)
    page.click('#toAdmin'); page.wait_for_selector('#vAdmin:not(.hide)'); page.wait_for_selector('#adList .adteam')
    at = page.inner_text('#vAdmin')
    check('Parkview Baseball' in at and 'Pens this week' in at and 'Owner:' in at, 'admin sees App usage with each team and totals')
    check('Lost arm slot' not in at and 'Jake' not in at, 'App usage shows counts only (no players or notes)')
    page.screenshot(path=f'{SHOTS}/17-app-usage.png', full_page=True)
    page.click('#adBack'); page.wait_for_selector('#vTeam:not(.hide)')

    # admin account with no team: App usage is on the set-up-your-team screen
    sdb = mockdb(page); sdb['app_admin_emails'] = ['admin@example.test']; seedA = json.dumps(json.dumps(sdb))
    cA = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True); setup(cA)
    cA.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('mockdb',{seedA});sessionStorage.setItem('seeded','1')}}")
    pA = cA.new_page(); pA.goto(BASE + '/'); pA.wait_for_selector('#vLogin:not(.hide)')
    pA.click('#lSwap'); pA.fill('#lEmail', 'admin@example.test'); pA.fill('#lPass', 'password123'); pA.click('#lGo')
    pA.wait_for_selector('#vTeamNew:not(.hide)'); pA.wait_for_selector('#adminNoTeam:not(.hide)', timeout=5000)
    pA.click('#toAdmin2'); pA.wait_for_selector('#adList .adteam')
    check('Parkview Baseball' in pA.inner_text('#adList') and pA.inner_text('#adBack') == '‹ Back', 'admin with no team opens App usage from the set-up screen')
    pA.click('#adBack'); pA.wait_for_selector('#vTeamNew:not(.hide)')
    pA.fill('#tName', 'Demo Devils'); pA.click('#vTeamNew .go'); pA.wait_for_selector('#vHome:not(.hide)')
    pA.click('#toTeam'); opn(pA); pA.wait_for_selector('#adminCard:not(.hide)', timeout=5000)
    pA.click('#toAdmin'); pA.wait_for_selector('#adList .adteam')
    check('Your demo team' in pA.inner_text('#adList') and pA.inner_text('#adTotals').startswith('1'), 'admin with a demo team: App usage on Team & coaches, demo team labeled and left out of totals')
    cA.close()
    p2c = browser.new_context(); setup(p2c); x = p2c.new_page(); x.goto(BASE + '/'); x.wait_for_selector('#vLogin:not(.hide)')
    x.click('#lSwap'); x.fill('#lEmail', 'nobody@example.test'); x.fill('#lPass', 'password123'); x.click('#lGo'); x.wait_for_selector('#vTeamNew:not(.hide)'); x.wait_for_timeout(500)
    check(x.is_hidden('#adminNoTeam'), 'a new coach (not admin) does not see App usage')
    p2c.close()

    # --- team look: colors + logo (owner)
    def png(w, h, rgba):
        import zlib, struct
        raw = b''.join(b'\x00' + bytes(rgba) * w for _ in range(h))
        chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
        return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
    check(page.is_visible('#lookCard'), 'owner sees Team look')
    page.fill('#bPrimary', '#f2c200'); page.fill('#bAccent', '#5b2a86')
    page.set_input_files('#bLogoFile', files=[{'name': 'logo.png', 'mimeType': 'image/png', 'buffer': png(600, 300, (200, 30, 40, 255))}])
    page.wait_for_selector('#bLogoImg:not(.hide)')
    page.screenshot(path=f'{SHOTS}/13-team-look.png', full_page=True)
    page.click('#bSave'); page.wait_for_function("getComputedStyle(document.querySelector('header')).backgroundColor !== 'rgb(31, 79, 143)'", timeout=3000)
    hb = page.evaluate("getComputedStyle(document.querySelector('header')).backgroundColor"); hc = page.evaluate("getComputedStyle(document.querySelector('header')).color")
    check(hb == 'rgb(242, 194, 0)' and hc == 'rgb(20, 26, 34)', f'header uses the team color with readable (dark) text on gold ({hb}, {hc})')
    lw = page.evaluate("document.getElementById('hLogo').naturalWidth")
    check(page.is_visible('#hLogo') and 0 < lw <= 256, f'logo shows in the top bar, shrunk to {lw}px wide')
    lc = page.evaluate("getComputedStyle(document.querySelector('.linkbtn')).color")
    check(lc != 'rgb(242, 194, 0)', f'links use a darker shade of a light team color ({lc})')
    page.wait_for_timeout(1500)
    tb = mockdb(page)['teams'][0]['settings'].get('brand', {})
    check(tb.get('primary') == '#f2c200' and tb.get('accent') == '#5b2a86' and tb.get('logo', '').startswith('data:image/png;base64,'), 'team look saved to the database')
    page.reload(); page.wait_for_selector('#vHome:not(.hide)')
    check(page.evaluate("getComputedStyle(document.querySelector('.go')).backgroundColor") == 'rgb(91, 42, 134)', 'button color sticks after reopening')
    page.screenshot(path=f'{SHOTS}/14-home-branded.png')
    page.click('#toTeam'); opn(page); page.wait_for_selector('#lookCard:not(.hide)')
    page.click('#bLogoRm'); page.click('#bReset'); page.click('#bSave'); page.wait_for_selector('#hLogo.hide', state='attached', timeout=3000); page.wait_for_timeout(1500)
    check(page.evaluate("getComputedStyle(document.querySelector('header')).backgroundColor") == 'rgb(31, 79, 143)' and page.is_hidden('#hLogo'), 'back to default colors, logo removed')

    page.set_viewport_size({'width': 375, 'height': 600})
    page.click('#vTeam [data-home]'); page.click('#start'); page.wait_for_selector('#vChart:not(.hide)')
    bottom = page.evaluate("document.getElementById('log').getBoundingClientRect().bottom")
    check(bottom <= 600, f'small phone: Log button visible without scrolling ({bottom:.0f} <= 600)')
    page.screenshot(path=f'{SHOTS}/08-charting-small-phone.png')

    # sign out warns? (all synced here) then sign back in
    page.click('#end'); page.click('#end'); page.wait_for_selector('#vHome:not(.hide)')
    page.wait_for_timeout(800); nsess = len(mockdb(page)['bullpen_sessions'])
    check(page.locator('#hist button').count() == nsess, f'ending an empty pen discards it ({page.locator("#hist button").count()} in history, {nsess} in database)')
    page.click('#toTeam'); opn(page); page.click('#vTeam [data-signout]'); page.wait_for_selector('#vLogin:not(.hide)')
    page.fill('#lEmail', 'coach@parkview.test'); page.fill('#lPass', 'wrongpass1'); page.click('#lGo'); page.wait_for_timeout(300)
    check('Invalid login' in page.inner_text('#lErr'), 'wrong password shows an error')
    page.fill('#lPass', 'password123'); page.click('#lGo'); page.wait_for_selector('#vHome:not(.hide)')
    check(True, 'signs back in to the team')

    # --- add-to-home-screen card: iPhone shows steps, Android shows the menu steps, installed app shows nothing
    IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
    ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    ci = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, user_agent=IPHONE); setup(ci)
    pi = ci.new_page(); pi.on('pageerror', lambda e: errors.append('iphone: ' + str(e)))
    pi.goto(BASE + '/'); pi.wait_for_selector('#vLogin:not(.hide)')
    check(pi.is_visible('#instLogin .inst') and 'iPhone' in pi.inner_text('#instLogin'), 'iPhone: sign-in screen asks to add it to the Home Screen first')
    pi.click('#instLogin .inst-go'); pi.wait_for_selector('#instSheet')
    txt = pi.inner_text('#instSheet')
    check(pi.locator('#instSheet .inst-steps li').count() == 3 and 'Add to Home Screen' in txt and 'Safari' in txt, 'iPhone: sheet shows the 3 Safari steps')
    pi.screenshot(path=f'{SHOTS}/15-install-sheet-iphone.png')
    pi.click('#instSheet .inst-close'); check(pi.locator('#instSheet').count() == 0, 'sheet closes')
    pi.click('#instLogin .inst-x')
    pi.reload(); pi.wait_for_selector('#vLogin:not(.hide)')
    check(pi.locator('#instLogin .inst').count() == 0, 'dismissed card stays hidden on this device')
    pi.click('#lChart'); pi.wait_for_selector('#vPin:not(.hide)')
    check(pi.is_visible('#instPin .inst') and 'then enter the code there' in pi.inner_text('#instPin'), 'charting setup still says to add it first (matters there)')
    pi.screenshot(path=f'{SHOTS}/16-install-card-pin.png')
    ci.close()
    ca = browser.new_context(viewport={'width': 412, 'height': 900}, has_touch=True, is_mobile=True, user_agent=ANDROID); setup(ca)
    pa = ca.new_page(); pa.goto(BASE + '/'); pa.wait_for_selector('#vLogin:not(.hide)')
    pa.click('#instLogin .inst-go'); pa.wait_for_selector('#instSheet')
    check('Add to home screen' in pa.inner_text('#instSheet') and 'Chrome' in pa.inner_text('#instSheet'), 'Android: sheet shows the Chrome menu steps')
    ca.close()
    cs = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, user_agent=IPHONE); setup(cs)
    cs.add_init_script("Object.defineProperty(navigator, 'standalone', {get: () => true})")
    ps = cs.new_page(); ps.goto(BASE + '/'); ps.wait_for_selector('#vLogin:not(.hide)')
    check(ps.locator('#instLogin .inst').count() == 0, 'opened from the Home Screen: no card')
    cs.close()
    browser.close()

srv.terminate()
check(not errors, 'no page errors' + ('' if not errors else ': ' + ' | '.join(errors[:5])))
fails = [m for ok, m in results if not ok]
print(f'\n{len(results) - len(fails)}/{len(results)} passed')
sys.exit(1 if fails else 0)
