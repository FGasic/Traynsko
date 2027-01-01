"""«Analizar con Trayner»: from a saved game to the back of its card, with a trap and a typical move; «nada», another
decision, closing halfway, a failed save and a failed network; and the end of a game in Entrenar, with both buttons and
the game kept once.
Run `DEV_FAKE_LICHESS=1 DEV_AUTO_APPROVE=1 npm run dev` first. `--quick`: one size and one language."""
import json, os, random, sys, time
import chess
from playwright.sync_api import sync_playwright
from qa_util import account, api, begin, enter_with_key, make_world, my_games, new_context, new_key, play

QUICK = '--quick' in sys.argv
args = [a for a in sys.argv[1:] if not a.startswith('--')]
SHOTS = args[0] if args else '/tmp/qa'
os.makedirs(SHOTS, exist_ok=True)
fails = []
def check(cond, msg):
    print(('ok   ' if cond else 'FAIL ') + msg, flush=True)
    if not cond: fails.append(msg)

GAMES = json.load(open(os.path.join(os.path.dirname(__file__), 'fixtures', 'postmortem-games.json')))
key = new_key('pm')
make_world('Repaso QA', key, [('Negras', 'b', [('typical', GAMES['typical']['line']), ('trap', GAMES['trap']['line'])]), ('Blancas', 'w', [('none', GAMES['none']['line'])])])
WHO = 'PM' + ''.join(random.choice('abcdefghjkmnp') for _ in range(8))   # an account without cards from other checks
me = account(WHO)
tok = api('POST', 'enter', {'password': key}, user=me)['entries'][0]['token']
reps = api('GET', 'content', token=tok, user=me)['reps']
def line_of(name): return next((r, l) for r in reps for l in r['lines'] if l['uci'] == GAMES[name]['line'])
def add(name, title=None, plies=None):
    g, (r, l) = GAMES[name], line_of(name)
    sans, n = g['sans'].split(' '), len(g['line'].split(' '))
    sans = sans[:plies] if plies else sans
    api('POST', 'games', {'player': WHO, 'game': {
        'repId': r['id'], 'repName': r['name'], 'lineId': l['id'], 'lineEvent': r['name'], 'lineWhite': title or g['title'], 'lineBlack': '?', 'userColor': g['color'],
        'botId': 'trayner', 'botName': 'GM J.K. Duda', 'botElo': 2250, 'result': '1-0' if g['color'] == 'b' else '0-1', 'termination': 'Abandono', 'timeControl': '600+5',
        'sans': sans, 'clocks': [600000 - 9000 * max(0, i - n + 1) for i in range(len(sans))], 'linePlies': n, 'lineErrors': 0}}, token=tok, user=me)
# the trap's card is won, the other is not
r, l = line_of('trap'); api('POST', 'medals', {'repId': r['id'], 'lineId': l['id'], 'startPly': 0, 'errors': 0, 'hints': 0, 'via': 'game'}, token=tok, user=me)
add('none'); add('none', 'Solo la línea', len(GAMES['none']['line'].split(' '))); add('typical'); add('trap')

OVER = """() => { const w = innerWidth, body = document.querySelector('.pm-body'); const wide = [...document.querySelectorAll('.pm *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1 && !e.closest('cg-container, .acard-art, .sr-only'); });
  return { page: document.scrollingElement.scrollWidth - w, body: body.scrollWidth - body.clientWidth, wide: wide.slice(0, 3).map((e) => e.className || e.tagName) }; }"""
READY = "() => { const b = document.querySelector('.pm-main'); return b && !b.disabled; }"
def fits(page, tag):
    o = page.evaluate(OVER)
    check(o['page'] <= 0 and o['body'] <= 1 and not o['wide'], f'{tag}: nothing wider than the screen {o}')

def open_game(page, title):
    my_games(page)
    page.locator('.my-games .game', has_text=title).first.click(); page.wait_for_selector('.viewer cg-board'); page.wait_for_timeout(300)
    page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.pm cg-board')

def xy(page, s):
    box = page.locator('.pm cg-board').bounding_box(); u = box['width'] / 8
    white = page.evaluate("() => document.querySelector('.pm .cg-wrap').classList.contains('orientation-white')")
    f, r = ord(s[0]) - 97, int(s[1]) - 1
    c, q = (f, 7 - r) if white else (7 - f, r)
    return box['x'] + (c + .5) * u, box['y'] + (q + .5) * u
def tap(page, s, touch): (page.touchscreen.tap if touch else page.mouse.click)(*xy(page, s)); page.wait_for_timeout(120)

def walk(page, tag, touch, idea=None, shots=False):
    """From the stop to the card; returns what the table said and the texts on the way."""
    said = []
    def step(n):
        fits(page, f'{tag} {n}')
        if shots: page.screenshot(path=f'{SHOTS}/pm-{tag}-{n}.png')
        said.append(page.locator('.pm-panel').inner_text().replace('\n', ' '))
    page.wait_for_selector('.pm-bar', timeout=120000); page.wait_for_timeout(400); step('1-ideas')
    if idea:
        tap(page, idea[:2], touch); tap(page, idea[2:4], touch); page.wait_for_timeout(900)
        check(page.locator('.pm-panel .pm-chip').count() == 2, f'{tag}: a move on the board is one more idea')
    page.locator('.pm-main').click(); page.wait_for_selector('.pm-mx', timeout=90000); page.wait_for_timeout(400); step('2-first')
    page.locator('.pm-mx button').first.click(); page.wait_for_timeout(900)
    check(page.locator('.pm-nav mark').count() == 1 and page.locator('.pm-nav .nav-btn').count() == 2, f'{tag}: a result opens its line on the board')
    # from there, a move of their own: its verdict, and an answer
    page.wait_for_timeout(600)
    for _ in range(12):
        if page.locator('.pm-nav .nav-btn').first.is_disabled(): break
        page.locator('.pm-nav .nav-btn').first.click(); page.wait_for_timeout(90)
    page.locator('.pm-nav .nav-btn').nth(1).click(); page.wait_for_timeout(350)   # the real answer: their turn
    mv = page.evaluate("() => { const s = window.__postMortem.study, r = s.rows[s.mine]; return r.pol.filter((m) => m.uci.length === 4 && m.uci !== s.d.mine)[1].uci; }")
    tap(page, mv[:2], touch); tap(page, mv[2:4], touch)
    page.wait_for_function("() => document.querySelector('.pm-nav .pips') && document.querySelectorAll('.pm-nav mark').length === 1 && !document.querySelector('.pm-nav .spinner')", timeout=30000); page.wait_for_timeout(900)
    free = page.evaluate("() => { const all = [...document.querySelectorAll('.pm-nav p span:not(.pips), .pm-nav p mark')]; return { n: all.length, at: all.findIndex((x) => x.tagName === 'MARK') }; }")
    check(free['n'] >= 3 and free['at'] == 2, f'{tag}: their own move on the board gets its verdict and an answer {free}')
    fits(page, f'{tag} 2b-free')
    if shots: page.screenshot(path=f'{SHOTS}/pm-{tag}-2b-free.png')
    page.locator('.pm-main').click(); page.wait_for_timeout(900); n = 0
    while page.locator('.pm-four').count() and n < 6:
        if not n: step('3-ask')
        if n % 2 == 0 and page.locator('.pm-panel .pm-chip').count(): page.locator('.pm-panel .pm-chip').first.click()
        else:   # on the board: what people play there
            mv = page.evaluate("() => { const t = document.querySelector('.pm-four .now b').innerText, st = window.__postMortem.study; return st.rows.find((r) => t.endsWith(r.san)).pol.find((m) => m.uci.length === 4).uci; }")
            tap(page, mv[:2], touch); tap(page, mv[2:4], touch)
        n += 1; page.wait_for_timeout(1300)
    page.wait_for_selector('.pm-mx', timeout=120000); page.wait_for_timeout(1200); step('4-table')
    table = page.evaluate("() => { const s = window.__postMortem.study; return s.reading && { kind: s.reading.kind, rows: s.rows.length, k: s.k }; }")
    page.wait_for_function(READY, timeout=180000)
    page.locator('.pm-main').click(); page.wait_for_timeout(900)
    if page.locator('.pm-cmp').count():
        step('5-why')
        und = page.evaluate("() => window.__postMortem.study.undone.map((x) => ({ now: x.now, flip: x.flip }))")
        for x in [x for x in und if not x['flip']][:1]:
            tap(page, x['now'], touch); page.wait_for_timeout(500)
            check(page.locator('.pm-cmp').count() == 2 and page.locator('.pm-main').count() == 0, f'{tag}: a piece that does not decide it')
        tap(page, next(x for x in und if x['flip'])['now'], touch); page.wait_for_timeout(700); step('6-decides')
        page.wait_for_timeout(2300); page.wait_for_function(READY, timeout=180000); page.locator('.pm-main').click()
    page.wait_for_selector('.pm-flip'); page.wait_for_timeout(2200); step('7-card')
    return table, said

with sync_playwright() as p:
    b = p.chromium.launch()
    errs = []
    def new(w, h):
        ctx = new_context(b, w, h); page = ctx.new_page(); page.on('pageerror', lambda e: errs.append(str(e))); return ctx, page

    # 1. a trap whose card is won: all the way, and the card in the Atlas
    for w, h in ([(393, 852)] if QUICK else [(393, 760), (320, 568), (740, 360), (1280, 800)]):
        tag, touch = f'trap-{w}x{h}', w < 1000
        ctx, page = new(w, h); enter_with_key(page, key, WHO); open_game(page, GAMES['trap']['title'])
        table, said = walk(page, tag, touch, idea='a7a6', shots=True)
        check(table and table['kind'] == 'trap' and table['rows'] >= 2, f'{tag}: the trap is found {table}')
        check('Guardada en tu Atlas.' in said[-1], f'{tag}: the idea is kept')
        check(page.locator('.cflip.turned').count() == 1, f'{tag}: the card turns over')
        page.get_by_role('button', name='Ver en el Atlas').click(); page.wait_for_selector('.acard-sheet .cflip.turned', timeout=15000); page.wait_for_timeout(1200)
        check(page.locator('.pm').count() == 0 and page.locator('.acard-turn').count() == 1, f'{tag}: the Atlas opens the card on its back')
        check(page.evaluate('() => document.scrollingElement.scrollWidth - innerWidth') <= 0, f'{tag}: the card fits')
        page.screenshot(path=f'{SHOTS}/pm-{tag}-8-atlas.png')
        ctx.close()

    # 2. a typical move, closed halfway and carried on; the card is not won yet
    ctx, page = new(1280, 800) if not QUICK else new(393, 852); touch = QUICK
    enter_with_key(page, key, WHO); open_game(page, GAMES['typical']['title'])
    page.wait_for_selector('.pm-bar', timeout=120000); page.wait_for_timeout(300); page.locator('.pm-main').click(); page.wait_for_selector('.pm-mx', timeout=90000)
    page.locator('.pm-main').click(); page.wait_for_timeout(900); page.locator('.pm-panel .pm-chip').first.click(); page.wait_for_timeout(1000)
    before = page.locator('.pm-panel h2').inner_text()
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    check(page.locator('.pm').count() == 0 and page.locator('.viewer').count() == 1, 'Escape closes the analysis, not the viewer underneath')
    check(page.evaluate('() => window.__postMortem.sf === null'), 'closed: its engine is free')
    page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.pm-four'); page.wait_for_timeout(700)
    check(page.locator('.pm-panel h2').inner_text() == before, f'opened again: where it was left «{before}»')
    while page.locator('.pm-four').count(): page.locator('.pm-panel .pm-chip').first.click(); page.wait_for_timeout(1200)
    page.wait_for_selector('.pm-mx', timeout=120000); page.wait_for_function("() => { const s = window.__postMortem.study; return s.reading !== undefined; }", timeout=120000); page.wait_for_timeout(900)
    title = page.locator('.pm-panel h2').inner_text()
    check('sirve contra' in title and page.locator('.pm-mx .top').count() == 1, f'the typical move: «{title}»')
    page.locator('.pm-mx button').nth(1).click(); page.wait_for_timeout(300); page.keyboard.press('ArrowLeft'); page.wait_for_timeout(200); page.keyboard.press('ArrowRight'); page.wait_for_timeout(200)
    at = page.locator('.pm-nav mark').inner_text(); page.wait_for_timeout(1500)
    check(page.locator('.pm-nav mark').inner_text() == at, 'the arrow keys take the controls of the line')
    # a save that fails, and again
    page.route('**/api/findings', lambda r: r.abort() if r.request.method == 'POST' else r.continue_())
    page.wait_for_function(READY, timeout=180000); page.locator('.pm-main').click(); page.wait_for_timeout(900)
    if page.locator('.pm-cmp').count():
        und = page.evaluate("() => window.__postMortem.study.undone.map((x) => ({ now: x.now, flip: x.flip }))")
        tap(page, next(x for x in und if x['flip'])['now'], touch); page.wait_for_timeout(3000); page.wait_for_function(READY, timeout=180000); page.locator('.pm-main').click()
    page.wait_for_selector('.pm-flip'); page.wait_for_selector('.pm-panel .save-msg.bad', timeout=10000)
    check(page.get_by_role('button', name='Reintentar').count() == 1, 'a save that fails says so')
    page.unroute('**/api/findings'); page.get_by_role('button', name='Reintentar').click(); page.wait_for_selector('.pm-panel .save-msg.good', timeout=10000)
    check('cuando ganes la carta' in page.locator('.pm-panel').inner_text(), 'and can be tried again; the card is still to be won')
    # another decision of the same game
    page.locator('.pm-others .pm-chip').first.click(); page.wait_for_selector('.pm-bar', timeout=60000)
    check(page.evaluate('() => window.__postMortem.study.k') == 0, 'another decision')
    ctx.close()

    # 3. nothing to keep, and nothing to look at
    ctx, page = new(393, 760); enter_with_key(page, key, WHO); open_game(page, 'Solo la línea'); page.wait_for_timeout(500)
    check('Nada que repasar' in page.locator('.pm-panel').inner_text() and page.locator('.pm-panel a[href*="lichess.org/analysis/pgn/"]').count() == 1, 'a game that ends with the line: Lichess instead')
    page.keyboard.press('Escape'); page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.locator('.my-games .game', has_text=GAMES['none']['title']).first.click(); page.wait_for_selector('.viewer cg-board'); page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.pm cg-board')
    page.wait_for_function("() => window.__postMortem.phase !== 'looking'", timeout=180000); page.wait_for_timeout(500)
    st = page.evaluate('() => window.__postMortem.phase'); fits(page, 'nothing'); page.screenshot(path=f'{SHOTS}/pm-nothing.png')
    check(st == 'nothing' and page.locator('.pm-others .pm-chip').count() == 6, f'nothing worth a card, and the six decisions to choose from ({st})')
    ctx.close()

    # 4. without the network behind Trayner: it says so, and tries again
    ctx, page = new(393, 760); page.route('**/*.onnx', lambda r: r.abort()); enter_with_key(page, key, WHO); open_game(page, GAMES['trap']['title'])
    page.wait_for_function("() => window.__postMortem.phase === 'failed'", timeout=60000); page.wait_for_timeout(300)
    check('No he podido analizarla' in page.locator('.pm-panel').inner_text(), 'no network: it says so'); fits(page, 'failed'); page.screenshot(path=f'{SHOTS}/pm-failed.png')
    page.unroute('**/*.onnx'); page.get_by_role('button', name='Reintentar').click(); page.wait_for_selector('.pm-bar', timeout=120000)
    check(True, 'and «Reintentar» finds the stop'); ctx.close()

    # 5. the end of a game in Entrenar: both buttons, and the game kept once
    for w, h in ([(393, 760)] if QUICK else [(393, 760), (1280, 800)]):
        tag, touch = f'end-{w}x{h}', w < 1000
        ekey = new_key('end'); line = 'd2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6'; make_world('Fin QA', ekey, [('Benko', 'b', [('a0', line)])])
        ctx, page = new(w, h); posts = []
        page.on('request', lambda r: posts.append(r.method) if r.url.endswith('/api/games') and r.method == 'POST' else None)
        enter_with_key(page, ekey, WHO); begin(page); page.wait_for_timeout(600)
        for mv in line.split(' ')[1::2]: play(page, mv, touch=touch, wait=900)
        n, t = 0, time.time()
        while n < 3 and time.time() - t < 120:
            c = chess.Board(page.evaluate('() => window.__traynskoFen()'))
            if c.turn == chess.BLACK:
                good = [m for m in ['g7g6', 'f8g7', 'e8g8', 'd7d6', 'c8a6', 'b8d7'] if chess.Move.from_uci(m) in c.legal_moves] or [m.uci() for m in c.legal_moves if not m.promotion]
                play(page, good[0], touch=touch, wait=500); n += 1
            else: page.wait_for_timeout(300)
        page.wait_for_timeout(1200)
        page.locator('.train .actions button[aria-label*="bandonar"]').first.click(); page.locator('.train button', has_text='Sí, abandonar').click(); page.wait_for_selector('.an-ask', timeout=15000); page.wait_for_timeout(600)
        page.screenshot(path=f'{SHOTS}/pm-{tag}.png')
        href = page.locator('.an-btns a').get_attribute('href')
        check(href.startswith('https://lichess.org/analysis/pgn/1._d4_Nf6_2._c4_c5_3._d5_b5_4._cxb5_a6') and href.endswith('?color=black#8'), f'{tag}: the game on Lichess, at the end of the line {href[:70]}…')
        check(not posts, f'{tag}: nothing is kept until the player says so')
        ctx.route('https://lichess.org/**', lambda r: r.fulfill(status=200, body='ok'))
        with ctx.expect_page() as np: page.locator('.an-btns a').click()
        np.value.close(); page.wait_for_timeout(900)
        check(len(posts) == 1 and 'Guardada' in page.locator('.save-ask').inner_text(), f'{tag}: analysing it on Lichess keeps it')
        page.locator('.an-btns .btn.primary').click(); page.wait_for_selector('.pm cg-board'); page.wait_for_timeout(600)
        page.keyboard.press('Escape'); page.wait_for_timeout(300)
        check(len(posts) == 1 and page.locator('.pm').count() == 0 and page.locator('.an-ask').count() == 1, f'{tag}: with Trayner, kept once; closing goes back to the result')
        page.locator('.sheet-foot .btn.primary').click(); page.wait_for_timeout(500)
        check(page.evaluate('() => !window.__postMortem || window.__postMortem.sf === null'), f'{tag}: the next line frees its engine')
        ctx.close()

    # 6. every language, on the narrowest phone: the steps with most text
    for lang in ([] if QUICK else ['en', 'ca', 'fr', 'de', 'it', 'ro']):
        ctx, page = new(320, 640); enter_with_key(page, key, WHO); page.evaluate("(l) => localStorage.setItem('traynsko:lang', l)", lang); page.reload(); page.wait_for_selector('.tab', timeout=20000); page.wait_for_timeout(900)
        page.locator('.tab').nth(4).click(); page.locator('.scroll-btn').click(); page.wait_for_selector('.my-games .game')
        page.locator('.my-games .game', has_text=GAMES['trap']['title']).first.click(); page.wait_for_selector('.viewer cg-board'); page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.pm cg-board')
        walk(page, f'{lang}-320', True, shots=True); ctx.close()

    check(not errs, f'no page errors {errs[:3]}')
    b.close()

print('\nFAILED: ' + str(len(fails)) if fails else '\nAll good')
for f in fails: print('  - ' + f)
sys.exit(1 if fails else 0)
