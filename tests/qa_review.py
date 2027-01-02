"""«Analizar con Trayner»: from a saved game, what else they considered with its score, the whole game with its signs, and
the summary on the back of its card; opened again, annotated; closing halfway, a failed save, no engine and no Maia; the
end of a game in Entrenar, with the review already following it; seven languages on the narrowest phone.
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

GAMES = json.load(open(os.path.join(os.path.dirname(__file__), 'fixtures', 'review-games.json')))
key = new_key('rv')
make_world('Repaso QA', key, [('Negras', 'b', [(n, g['line']) for n, g in GAMES.items()])])
WHO = 'RV' + ''.join(random.choice('abcdefghjkmnp') for _ in range(8))   # an account without cards from other checks
me = account(WHO)
tok = api('POST', 'enter', {'password': key}, user=me)['entries'][0]['token']
reps = api('GET', 'content', token=tok, user=me)['reps']
def line_of(name): return next((r, l) for r in reps for l in r['lines'] if l['uci'] == GAMES[name]['line'])
def add(name, title=None, plies=None, think=None):
    """A game in the log. `think`: seconds spent on the player's n-th move after the line: (n, seconds)."""
    g, (r, l) = GAMES[name], line_of(name)
    sans, n = g['sans'].split(' '), len(g['line'].split(' '))
    sans = sans[:plies] if plies else sans
    clocks, left = [], [600000, 600000]
    for i in range(len(sans)):
        own = (i % 2 == 0) == (g['color'] == 'w')
        left[i % 2] += 5000 - (0 if i < n else think[1] * 1000 if think and own and (i - n) // 2 == think[0] else 9000); clocks.append(left[i % 2])
    api('POST', 'games', {'player': WHO, 'game': {
        'repId': r['id'], 'repName': r['name'], 'lineId': l['id'], 'lineEvent': r['name'], 'lineWhite': title or g['title'], 'lineBlack': '?', 'userColor': g['color'],
        'botId': 'trayner', 'botName': 'GM J.K. Duda', 'botElo': 2250, 'result': '1-0' if g['color'] == 'b' else '0-1', 'termination': 'Abandono', 'timeControl': '600+5',
        'sans': sans, 'clocks': clocks, 'linePlies': n, 'lineErrors': 0}}, token=tok, user=me)
# the first card is won, the others are not
r, l = line_of('trap'); api('POST', 'medals', {'repId': r['id'], 'lineId': l['id'], 'startPly': 0, 'errors': 0, 'hints': 0, 'via': 'game'}, token=tok, user=me)
add('trap')   # the rest are added when their turn comes: the log shows the newest

OVER = """() => { const w = innerWidth, body = document.querySelector('.rv-body'); const wide = [...document.querySelectorAll('.rv *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1 && !e.closest('cg-container, .acard-art, .sr-only'); });
  return { page: document.scrollingElement.scrollWidth - w, body: body.scrollWidth - body.clientWidth, wide: wide.slice(0, 3).map((e) => e.className || e.tagName) }; }"""
DONE = "() => window.__review && window.__review.done"
def fits(page, tag):
    o = page.evaluate(OVER)
    if page.viewport_size['width'] > 1000:
        idle = page.evaluate("() => { const b = document.querySelector('.rv-body'); return b.scrollHeight - b.clientHeight; }")
        check(idle <= 1, f'{tag}: on a computer everything is in sight, without a scroll bar for nothing ({idle})')
    cut = page.evaluate("() => [...document.querySelectorAll('.rv-tabs button, .rv .btn, .rv h2')].filter((b) => b.scrollWidth > b.clientWidth + 1 && !b.closest('.viewer-title')).map((b) => b.innerText)")
    check(o['page'] <= 0 and o['body'] <= 1 and not o['wide'] and not cut, f'{tag}: nothing wider than the screen, no word cut {o} {cut}')

def open_game(page, title):
    my_games(page)
    page.locator('.my-games .game', has_text=title).first.click(); page.wait_for_selector('.viewer cg-board'); page.wait_for_timeout(300)
    page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.rv cg-board')

def xy(page, s):
    box = page.locator('.rv cg-board').bounding_box(); u = box['width'] / 8
    white = page.evaluate("() => document.querySelector('.rv .cg-wrap').classList.contains('orientation-white')")
    f, q = ord(s[0]) - 97, int(s[1]) - 1
    c, d = (f, 7 - q) if white else (7 - f, q)
    return box['x'] + (c + .5) * u, box['y'] + (d + .5) * u
def tap(page, s, touch): (page.touchscreen.tap if touch else page.mouse.click)(*xy(page, s)); page.wait_for_timeout(120)
def move(page, u, touch): page.evaluate("() => document.querySelector('.rv-body').scrollTo(0, 0)"); tap(page, u[:2], touch); tap(page, u[2:4], touch)
tab = lambda page, i: page.locator('#rv-pages button').nth(i)
text = lambda page: page.locator('.rv-panel').inner_text().replace('\n', ' ')
ideas = lambda page: page.evaluate("() => [...document.querySelectorAll('.rv-idea')].map((e) => ({ move: e.querySelector('.rv-mv').innerText, ev: e.querySelector('.rv-ev').innerText, sign: e.querySelector('.sg')?.firstChild.data ?? null }))")

LIFE = """() => { const r = document.querySelector('.rv'); if (!r) return 'closed'; return [r.innerText, [...r.querySelectorAll('*')].map((e) => (typeof e.className === 'string' ? e.className : '') + (e.getAttribute('aria-checked') ?? '') + (e.getAttribute('aria-expanded') ?? '')).join(), [...r.querySelectorAll('.rv-board piece')].map((e) => e.className + e.cgKey).sort().join()].join('|'); }"""
def lively(page, tag, back):
    """No button is there for show: each one that can be pressed changes something. `back`: puts the page as it was."""
    back(); page.wait_for_timeout(500); dead, n = [], page.locator('.rv button:visible:enabled').count()
    for i in range(n):
        back(); page.wait_for_timeout(350); e = page.locator('.rv button:visible:enabled').nth(i)
        # what is chosen already, and the way out, are another matter
        if e.count() == 0 or e.evaluate("(e) => e.matches('[aria-checked=true], .current:not([aria-pressed]), [aria-label=Cerrar]')"): continue
        name, was = (e.get_attribute('aria-label') or e.inner_text()).replace('\n', ' '), page.evaluate(LIFE); e.click(); page.wait_for_timeout(450)
        if page.evaluate(LIFE) == was: dead.append(name)
    back(); check(n > 3 and not dead, f'{tag}: {n} buttons, and all of them do something {dead}')

def walk(page, tag):
    """Every moment of «Tus ideas», with its best move shown, up to the game."""
    n = 0
    while page.locator('.rv-idea').count():
        name = page.locator('.rv-panel h2').inner_text(); page.get_by_role('button', name='Ver la mejor').click(); page.wait_for_timeout(250)
        check(page.locator('.rv-tag', has_text='la mejor').count() == 1, f'{tag}: the best move at {name}: {ideas(page)}')
        page.locator('.rv-main').click(); page.wait_for_timeout(500); n += 1
    check(page.locator('.rv-moves').count() == 1 and page.locator('.guard').count() == 0, f'{tag}: every moment can be gone through, up to the game ({n})')
    # and gone through again: the page is there for whoever asks for it
    tab(page, 0).click(); page.wait_for_timeout(500); chips = page.locator('.rv-spots button')
    check(page.locator('.rv-idea').count() > 0 and tab(page, 0).get_attribute('aria-checked') == 'true' and chips.count() == (n if n > 1 else 0), f'{tag}: «Tus ideas» opens again, with its {n} moments')
    if n > 1:
        names = []
        for i in range(n): chips.nth(i).click(); page.wait_for_timeout(250); names.append(page.locator('.rv-panel h2').inner_text().split(',')[0])
        check(len(set(names)) == n and page.locator('.rv-nav .nav-btn').nth(1).is_disabled(), f'{tag}: from one to another {names}')
        page.locator('.rv-nav .nav-btn').nth(0).click(); page.wait_for_timeout(250)
        check(page.locator('.rv-panel h2').inner_text().split(',')[0] == names[-2], f'{tag}: with the arrows too')
    page.locator('.rv-main').click(); page.wait_for_timeout(400); check(page.locator('.rv-moves').count() == 1, f'{tag}: and back to the game')
    return n

def hitos(page, tag):
    """The bar under the board: from one sign to the next, the player's and the rival's, in order, and straight to any of them."""
    want = page.evaluate("() => window.__review.plies.filter((x) => x.sign).map((x) => x.i)"); go = lambda way: page.locator(f'.rv .hitos [aria-label="Hito {way}"]')
    at = lambda: page.evaluate('() => window.__review.memo.at'); page.keyboard.press('Home'); page.wait_for_timeout(200); got = []
    while go('siguiente').is_enabled() and len(got) < 99: go('siguiente').click(); page.wait_for_timeout(120); got.append(at())
    check(got == want and len(want) > 1 and page.locator('.rv .hitos-strip button').count() == len(want), f'{tag}: only the moves with a sign, in order {got}')
    back = []
    while go('anterior').is_enabled() and len(back) < 99: go('anterior').click(); page.wait_for_timeout(120); back.append(at())
    check(back == want[-2::-1], f'{tag}: and back'); k = (len(want) - 1) // 2; page.locator('.rv .hitos-strip button').nth(k).click(); page.wait_for_timeout(300)
    check(at() == want[k] and page.locator('.rv .hitos-strip .current').count() == 1 and page.locator('.rv-nav p .sg').count() == 1, f'{tag}: straight to one')
    page.keyboard.press('ArrowDown'); page.wait_for_timeout(150); down = at(); page.keyboard.press('ArrowUp'); page.wait_for_timeout(150); check([down, at()] == [want[k + 1], want[k]], f'{tag}: with the keys up and down')
    page.locator('.rv-nav [aria-label="Siguiente"]').click(); page.wait_for_timeout(150); check(at() == want[k] + 1, f'{tag}: the other bar still goes move by move')

def one_score(page, tag):
    """A position has one score: beside the move that led to it, at the head of the engine and on its first line, and no other line is better."""
    cells, odd, num = page.locator('button.rv-cell'), [], lambda t: float(t.replace('−', '-').replace('+', '').replace(',', '.')) if 'M' not in t and '1-0' not in t and '0-1' not in t else None
    for i in range(cells.count()):
        cells.nth(i).click(); page.wait_for_timeout(330)
        s = page.evaluate("() => [document.querySelector('.rv-cell.current .rv-ev').textContent, document.querySelector('.rv-engine-head b').textContent, ...[...document.querySelectorAll('.rv-engine li button b')].map((e) => e.textContent)]")
        white = page.evaluate('() => window.__review.fens[window.__review.memo.at + 1].split(" ")[1] === "w"'); v = [num(x) for x in s[2:]]
        if len(set(s[:3])) > 1 or any(x is not None and v[0] is not None and (x > v[0] if white else x < v[0]) for x in v): odd.append(s)
    check(cells.count() > 5 and not odd, f'{tag}: one score for each of the {cells.count()} positions {odd}')
    far = page.evaluate("() => { const l = window.__review.plies; return l.filter((x, k) => k && ['?!', '?', '??', 'x'].includes(x.sign)).map((x) => [x.san, l[l.indexOf(x) - 1].ev, x.best.ev, x.ev, x.loss]).filter(([, was, best, ev, loss]) => (was !== best && Math.abs(was - best) < 20) || Math.abs(Math.abs(best - ev) - loss) > 0); }")
    check(not far, f'{tag}: and a fault gives up what there is from the row before to its own {far}')

STILL = "() => document.querySelector('.rv-engine .spinner') === null && document.querySelectorAll('.rv-engine li button').length > 0"
def remembers(page, tag, i):
    """A position the engine has finished with is never worked out again."""
    cell = page.locator('button.rv-cell').nth(i); cell.click(); page.wait_for_function(STILL, timeout=90000); page.wait_for_timeout(200)
    was = page.locator('.rv-engine').inner_text(); page.keyboard.press('Home'); page.wait_for_timeout(500); cell.click(); page.wait_for_timeout(60); now = page.locator('.rv-engine').inner_text(); page.wait_for_timeout(400)
    check(now == was and page.evaluate(STILL) and page.evaluate('() => !window.__review.pool?.jobs.length'), f'{tag}: back at a position, its three lines are there at once and no engine works «{now.splitlines()[:2]}»')
    return was

def new_page(b, errs, w, h, depth=12):
    ctx = new_context(b, w, h); page = ctx.new_page(); page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('console', lambda m: errs.append(m.text[:200]) if m.type == 'error' and 'TypeError' in m.text else None)   # a screen that breaks says so there
    page.add_init_script(f'window.__reviewDepth = {depth};')   # the verdicts are the same work, only shallower
    return ctx, page

with sync_playwright() as p:
    b = p.chromium.launch()
    errs = []
    new = lambda w, h, depth=12: new_page(b, errs, w, h, depth)

    # 1. a game with one losing move, and its card won: all the way, and the card in the Atlas
    for w, h in ([(393, 852)] if QUICK else [(393, 852), (320, 568), (740, 360), (1280, 800)]):
        tag, touch = f'trap-{w}x{h}', w < 1000
        if w != 393: add('trap')   # a new one, without the review the last one left
        ctx, page = new(w, h); enter_with_key(page, key, WHO); open_game(page, GAMES['trap']['title'])
        page.wait_for_selector('.rv-idea', timeout=120000); page.wait_for_timeout(500)
        got = ideas(page)
        check('Tu primer error' in text(page).replace('TU PRIMER ERROR', 'Tu primer error') and got[0]['move'] == '14...Bxg5' and got[0]['sign'] == '??', f'{tag}: it asks at the first fault, with its sign and its score {got}')
        check(page.locator('.rv-nav .nav-btn').count() == 0, f'{tag}: one moment alone: no arrows that lead nowhere')
        t0 = time.time(); move(page, 'a7a6', touch); page.wait_for_function("() => { const e = document.querySelectorAll('.rv-idea .rv-ev'); return e.length === 2 && e[1].innerText !== '…'; }", timeout=20000)
        check(time.time() - t0 < 6, f'{tag}: a move on the board gets its score at once ({time.time() - t0:.1f} s)')
        page.wait_for_function("() => document.querySelectorAll('.rv-idea .sg').length === 2", timeout=60000); page.wait_for_timeout(700)
        check(page.evaluate('() => document.querySelectorAll(".rv .cg-shapes line, .rv .cg-shapes g line").length') >= 2, f'{tag}: both are drawn')
        fits(page, f'{tag} ideas'); page.screenshot(path=f'{SHOTS}/rv-{tag}-1.png')
        page.get_by_role('button', name='Ver la mejor').click(); page.wait_for_timeout(300)
        got = ideas(page); best = page.evaluate('() => { const x = window.__review.first; return x.best.san; }')
        check(any(x['move'] == '14...' + best for x in got) and 'la mejor' in text(page), f'{tag}: and the best one is shown when asked for {got}')
        page.locator('.rv-main').click(); page.wait_for_selector('.rv-moves'); page.wait_for_function(DONE, timeout=120000); page.wait_for_timeout(500)
        rows = page.evaluate("() => [...document.querySelectorAll('button.rv-cell')].map((e) => [e.querySelector('b').innerText, e.querySelector('.sg')?.firstChild.data ?? '', e.querySelector('.rv-ev').innerText])")
        check(len(rows) == 2 and rows[1][0] == 'Bxg5' and rows[1][1] == '??' and all(x[2] not in ('·', '…') for x in rows), f'{tag}: every move with its score, and its sign {rows}')
        check('Deja la partida perdida.' in text(page) and best in page.locator('.rv-say').inner_text(), f'{tag}: what was wrong, and the best move')
        check(page.locator('.rv-others button').count() >= (1 if best == 'a6' else 2), f'{tag}: under it, the best one and what they considered')
        page.wait_for_function("() => document.querySelectorAll('.rv-engine li button').length >= 3", timeout=60000); fits(page, f'{tag} game'); page.screenshot(path=f'{SHOTS}/rv-{tag}-2.png')
        page.locator('.rv-engine li button').first.click(); page.wait_for_timeout(400)
        check(page.get_by_role('button', name='Volver a la partida').count() == 1, f'{tag}: an engine line can be played on the board')
        page.locator('.rv-nav [aria-label="Volver"]').click(); page.wait_for_timeout(250)
        check(page.locator('.rv-nav .nav-btn').count() == 4, f'{tag}: and there is a way back')
        page.locator('.rv-nav .nav-btn').nth(1).click(); page.wait_for_timeout(250)
        check(page.locator('.rv-nav p').inner_text().startswith('14.') and 'Bd3' in page.locator('.rv-nav p').inner_text(), f'{tag}: a step back')
        move(page, 'h8h7', touch); page.wait_for_timeout(500)
        check(page.evaluate("() => window.__review.said.get(27).some((s) => s.u === 'h8h7')"), f'{tag}: a move of their own, from the game, counts as considered')
        if not touch: page.keyboard.press('ArrowLeft'); page.wait_for_timeout(200); page.keyboard.press('End'); page.wait_for_timeout(200); check('Bxg5' in page.locator('.rv-nav p').inner_text(), f'{tag}: and the arrow keys work')
        page.get_by_role('button', name='Qué significa cada signo').click(); page.wait_for_timeout(200)
        check(page.locator('.rv-legend dt .sg').count() == 8, f'{tag}: what each sign means'); fits(page, f'{tag} legend')
        tab(page, 2).click(); page.wait_for_selector('.rv-flip'); page.wait_for_selector('.rv-panel .save-msg.good', timeout=15000); page.wait_for_timeout(1700)
        check(page.locator('.cflip.turned').count() == 1 and page.locator('.rv-pair button').count() == 2 and 'en tu Atlas' in text(page), f'{tag}: the first fault, on the back of its card')
        fits(page, f'{tag} summary'); page.screenshot(path=f'{SHOTS}/rv-{tag}-3.png')
        page.locator('.rv-pair button').nth(1).click(); page.wait_for_timeout(1400)
        check(page.locator('.rv-moves').count() == 1 and page.get_by_role('button', name='Volver a la partida').count() == 1, f'{tag}: a tap on a move plays what follows')
        tab(page, 2).click(); page.wait_for_timeout(300)
        page.get_by_role('button', name='Ver en el Atlas').click(); page.wait_for_selector('.acard-sheet .cflip.turned', timeout=15000); page.wait_for_timeout(1200)
        check(page.locator('.rv').count() == 0 and page.locator('.acard-turn').count() == 1, f'{tag}: the Atlas opens the card on its back')
        check(page.evaluate('() => document.scrollingElement.scrollWidth - innerWidth') <= 0, f'{tag}: the card fits'); page.screenshot(path=f'{SHOTS}/rv-{tag}-4.png')
        ctx.close()

    # 2. opened again, on another device: annotated at once, in the log too
    ctx, page = new(393, 852); enter_with_key(page, key, WHO); my_games(page)
    page.locator('.my-games .game', has_text=GAMES['trap']['title']).first.click(); page.wait_for_selector('.viewer cg-board'); page.wait_for_timeout(500)
    check(page.locator('.viewer-moves .sg-lose').count() == 1 and page.locator('.viewer-moves .rv-ev').count() == 2, 'a saved game keeps its signs and its scores'); page.screenshot(path=f'{SHOTS}/rv-log.png')
    check(page.evaluate('() => document.scrollingElement.scrollWidth - innerWidth') <= 0, 'and fits')
    page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.rv-idea'); page.wait_for_timeout(200)
    check(page.evaluate(DONE) and len(ideas(page)) >= 3, f'its review opens as it was left, with what they considered {ideas(page)}'); walk(page, 'opened again')
    tab(page, 2).click(); page.wait_for_selector('.rv-panel .save-msg.good', timeout=15000)
    check('Ya van' not in text(page), 'and its fault is not counted twice'); ctx.close()

    # 3. a long game: the longest think, closing halfway, a failed save, every sign
    ctx, page = new(1280, 800) if not QUICK else new(393, 852); touch = QUICK
    add('long', think=(0, 75)); enter_with_key(page, key, WHO); open_game(page, GAMES['long']['title'])
    page.wait_for_selector('.rv-idea', timeout=60000); page.wait_for_timeout(300)
    check('1:15' in page.locator('.rv-panel h2').inner_text(), f'it asks about the longest think while it looks for the faults «{page.locator(".rv-panel h2").inner_text()}»')
    u = page.evaluate("() => { const j = window.__review, m = j.moments().find((x) => x.why === 'think'); return m && j.ply(m.i).fen; }")
    alt = next(m.uci() for m in chess.Board(u).legal_moves if not m.promotion and m.uci() != page.evaluate("() => { const j = window.__review, m = j.moments().find((x) => x.why === 'think'); return j.ply(m.i).u; }"))
    move(page, alt, touch); page.wait_for_timeout(900); n = len(ideas(page))
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    check(page.locator('.rv').count() == 0 and page.locator('.viewer').count() == 1, 'Escape closes the analysis, not the viewer underneath')
    check(page.evaluate('() => window.__review.pool === null'), 'closed: its engines are free')
    page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.rv-idea'); page.wait_for_timeout(500)
    check(n == 2 and len(ideas(page)) == 2, 'opened again: where it was left, with what they had said')
    tab(page, 1).click(); page.wait_for_function(DONE, timeout=400000); page.wait_for_timeout(400)
    st = page.evaluate("() => { const j = window.__review; return { n: j.total, ev: j.plies.every((x) => Number.isInteger(x.ev) && x.d >= 12), first: j.first && j.first.i, saved: JSON.stringify(j.save()).length }; }")
    check(st['n'] == 40 and st['ev'] and page.locator('button.rv-cell').count() == 40 and page.locator('.rv-cell .rv-ev', has_text='·').count() == 0, f'every move of the game has its verdict {st}')
    check(st['saved'] < 1500, f'and it takes little room: {st["saved"]} bytes'); fits(page, 'long game'); page.screenshot(path=f'{SHOTS}/rv-long-2.png')
    hitos(page, 'long game'); one_score(page, 'long game'); told = remembers(page, 'long game', 9)
    page.keyboard.press('Home'); page.wait_for_timeout(200)
    check(page.locator('.rv-nav p').inner_text() == 'Inicio' and 'no se juzgan' in text(page), 'the line itself is not judged')
    page.keyboard.press('End'); page.wait_for_timeout(300)
    seen = page.evaluate("() => { const l = document.querySelector('.rv-moves').getBoundingClientRect(), c = document.querySelector('.rv-cell.current').getBoundingClientRect(); return c.top >= l.top - 1 && c.bottom <= l.bottom + 1; }")
    check(seen, 'the move on the board stays in sight in the list')
    if st['first'] is not None:
        page.route('**/api/findings', lambda r: r.abort() if r.request.method == 'POST' else r.continue_())
        tab(page, 2).click(); page.wait_for_selector('.rv-panel .save-msg.bad', timeout=15000)
        check(page.get_by_role('button', name='Reintentar').count() == 1, 'a save that fails says so')
        page.unroute('**/api/findings'); page.get_by_role('button', name='Reintentar').click(); page.wait_for_selector('.rv-panel .save-msg.good', timeout=10000)
        check('cuando la ganes' in text(page), 'and can be tried again; the card is still to be won')
    again = {0: lambda: page.locator('.rv-spots button').first.click() if page.locator('.rv-spots').count() else None, 1: lambda: page.locator('.rv .hitos-strip button').nth(1).click(), 2: lambda: None}
    for i, name in ((0, 'the ideas'), (1, 'the game'), (2, 'the summary')): lively(page, f'long game, {name}', lambda: (page.locator('#rv-pages button').count() and tab(page, i).click(), page.wait_for_timeout(100), again[i]()))
    # the app is closed and opened again: what the engine knew is on the device
    page.wait_for_timeout(1300); page.reload(); page.wait_for_selector('.tab', timeout=20000); page.wait_for_timeout(700); open_game(page, GAMES['long']['title']); page.wait_for_selector('.rv-idea'); tab(page, 1).click(); page.wait_for_timeout(300)
    page.locator('button.rv-cell').nth(9).click(); page.wait_for_timeout(700)
    check(page.locator('.rv-engine').inner_text() == told and page.evaluate(STILL), f'another day, on the same device: still there, and no engine works «{page.locator(".rv-engine").inner_text().splitlines()[:2]}»'); ctx.close()
    # … and the same game from the log: its moments include a good move, where more can be considered
    ctx, page = new(393, 852); enter_with_key(page, key, WHO); open_game(page, GAMES['long']['title']); page.wait_for_selector('.rv-idea'); page.wait_for_timeout(300)
    good = page.evaluate("() => { const j = window.__review, m = j.moments().find((x) => x.why === 'think'), x = j.ply(m.i); return { done: j.done, asked: j.memo.cur.i === m.i, best: x.best.u === x.u, sign: x.sign, fen: x.fen, u: x.u }; }")
    check(good['done'] and good['asked'] and good['best'], f'the long game, opened from the log: the longest think was a good move {good}')
    had = len(ideas(page)); move(page, next(m.uci() for m in reversed(list(chess.Board(good['fen']).legal_moves)) if not m.promotion and m.uci() != good['u'] and m.uci() != alt), True)
    page.wait_for_function('(n) => document.querySelectorAll(".rv-idea .rv-ev").length > n && !document.querySelector(".rv-idea .spinner")', arg=had, timeout=60000)
    check('…' not in [x['ev'] for x in ideas(page)], f'and another move gets its score there {ideas(page)}')
    check(walk(page, 'long, from the log') >= 2, 'with more than one moment'); ctx.close()

    # 4. nothing to look at, and nothing wrong
    add('clean'); add('clean', 'Solo la línea', len(GAMES['clean']['line'].split(' ')))
    ctx, page = new(393, 760); enter_with_key(page, key, WHO); open_game(page, 'Solo la línea'); page.wait_for_timeout(500)
    check('Nada que repasar' in text(page) and page.locator('.rv-panel a[href*="lichess.org/analysis/pgn/"]').count() == 1 and page.locator('.rv-tabs').count() == 0, 'a game that ends with the line: Lichess instead')
    page.keyboard.press('Escape'); page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.locator('.my-games .game', has_text=GAMES['clean']['title']).first.click(); page.wait_for_selector('.viewer cg-board'); page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.rv cg-board')
    page.wait_for_function(DONE, timeout=180000); page.wait_for_timeout(500)
    first = page.evaluate('() => window.__review.first')
    check(first is None and page.locator('.rv-moves').count() == 1, f'no faults: straight to the game ({first and first["san"]})')
    tab(page, 0).click(); page.wait_for_timeout(500); check('Nada que preguntarte' in text(page).replace('NADA QUE PREGUNTARTE', 'Nada que preguntarte') and tab(page, 0).get_attribute('aria-checked') == 'true', 'and «Tus ideas» says that there is nothing to ask, instead of doing nothing'); fits(page, 'nothing to ask')
    page.locator('.rv-main').click(); page.wait_for_timeout(300); check(page.locator('.rv-moves').count() == 1, 'with a way on')
    tab(page, 2).click(); page.wait_for_timeout(500); fits(page, 'clean'); page.screenshot(path=f'{SHOTS}/rv-clean.png')
    check('Sin errores' in text(page).replace('SIN ERRORES', 'Sin errores') and page.locator('.rv-flip').count() == 0, 'and the summary says so, without making anything up'); ctx.close()

    # 5. without an engine: it says so, and tries again; without Maia, everything but the praise
    ctx, page = new(393, 760); enter_with_key(page, key, WHO); page.evaluate("() => { window.__Worker = window.Worker; window.Worker = class { constructor(u, ...a) { if (/stockfish/.test(String(u))) throw new Error('no engine'); return new window.__Worker(u, ...a); } }; }")
    add('long', 'Sin motor'); open_game(page, 'Sin motor'); page.wait_for_function('() => window.__review.failed', timeout=60000); page.wait_for_timeout(300)
    check('No he podido analizarla' in text(page).replace('NO HE PODIDO ANALIZARLA', 'No he podido analizarla'), 'no engine: it says so'); fits(page, 'failed'); page.screenshot(path=f'{SHOTS}/rv-failed.png')
    page.evaluate('() => { window.Worker = window.__Worker; }'); page.get_by_role('button', name='Reintentar').click(); page.wait_for_selector('.rv-idea, .rv-moves', timeout=120000)
    check(not page.evaluate('() => window.__review.failed'), 'and «Reintentar» works'); ctx.close()
    ctx, page = new(393, 760); page.route('**/*.onnx', lambda r: r.abort()); enter_with_key(page, key, WHO); add('clean', 'Sin Maia'); open_game(page, 'Sin Maia')
    page.wait_for_function(DONE, timeout=180000)
    check(page.evaluate("() => window.__review.plies.every((x) => !['!', '!!', '!?'].includes(x.sign))"), 'without the network behind Trayner there is no praise, and everything else stands'); ctx.close()

    # 6. the end of a game in Entrenar: the review follows it, both buttons, and the game kept once, with its signs
    for w, h in ([(393, 760)] if QUICK else [(393, 760), (1280, 800)]):
        tag, touch = f'end-{w}x{h}', w < 1000
        ekey = new_key('end'); line = 'd2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6'; make_world('Fin QA', ekey, [('Benko', 'b', [('a0', line)])])
        ctx, page = new(w, h); posts, puts = [], []
        page.add_init_script("Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });")
        page.on('request', lambda r: posts.append(r.method) if r.url.endswith('/api/games') and r.method == 'POST' else puts.append(r.url) if r.url.endswith('/review') and r.method == 'PUT' else None)
        enter_with_key(page, ekey, WHO); begin(page); page.wait_for_timeout(600)
        for mv in line.split(' ')[1::2]: play(page, mv, touch=touch, wait=900)
        n, t = 0, time.time()
        while n < 3 and time.time() - t < 120:
            c = chess.Board(page.evaluate('() => window.__traynskoFen()'))
            if c.turn == chess.BLACK:
                good = [m for m in ['g7g6', 'f8g7', 'e8g8', 'd7d6', 'c8a6', 'b8d7'] if chess.Move.from_uci(m) in c.legal_moves] or [m.uci() for m in c.legal_moves if not m.promotion]
                if n == 2: page.wait_for_timeout(1500)
                play(page, good[0], touch=touch, wait=500); n += 1
            else: page.wait_for_timeout(300)
        page.wait_for_timeout(1500)
        half = page.evaluate('() => ({ total: window.__review.total, settled: window.__review.settled, engines: window.__review.pool?.engines.length })')
        check(half['total'] >= 6 and half['settled'] >= 1, f'{tag}: the review follows the game, on the player\'s time {half}')
        page.locator('.train .actions button[aria-label*="bandonar"]').first.click(); page.locator('.train button', has_text='Sí, abandonar').click(); page.wait_for_selector('.an-ask', timeout=15000); page.wait_for_timeout(600)
        page.screenshot(path=f'{SHOTS}/rv-{tag}.png')
        href = page.locator('.an-btns a').get_attribute('href')
        check(href.startswith('https://lichess.org/analysis/pgn/1._d4_Nf6_2._c4_c5_3._d5_b5_4._cxb5_a6') and href.endswith('?color=black#8'), f'{tag}: the game on Lichess, at the end of the line {href[:70]}…')
        check(not posts, f'{tag}: nothing is kept until the player says so')
        ctx.route('https://lichess.org/**', lambda r: r.fulfill(status=200, body='ok'))
        with ctx.expect_page() as np: page.locator('.an-btns a').click()
        np.value.close(); page.wait_for_timeout(900)
        check(len(posts) == 1 and 'Guardada' in page.locator('.save-ask').inner_text(), f'{tag}: analysing it on Lichess keeps it')
        page.locator('.an-btns .btn.primary').click(); page.wait_for_selector('.rv cg-board'); page.wait_for_function(DONE, timeout=120000); page.wait_for_timeout(1200)
        check(len(puts) == 1, f'{tag}: its review is kept with it, once ({len(puts)})')
        page.keyboard.press('Escape'); page.wait_for_timeout(300)
        check(len(posts) == 1 and page.locator('.rv').count() == 0 and page.locator('.an-ask').count() == 1, f'{tag}: with Trayner, kept once; closing goes back to the result')
        page.evaluate('() => { window.__was = window.__review; }'); page.locator('.sheet-foot .btn.primary').click(); page.wait_for_timeout(500)
        check(page.evaluate('() => window.__was.pool === null'), f'{tag}: the next line frees its engines')
        ctx.close()

    # 7. every language, on the narrowest phone: the three pages
    if not QUICK: add('trap')
    for lang in ([] if QUICK else ['en', 'ca', 'fr', 'de', 'it', 'ro']):
        ctx, page = new(320, 640); enter_with_key(page, key, WHO); page.evaluate("(l) => localStorage.setItem('traynsko:lang', l)", lang); page.reload(); page.wait_for_selector('.tab', timeout=20000); page.wait_for_timeout(900)
        page.locator('.tab').nth(4).click(); page.locator('.scroll-btn').click(); page.wait_for_selector('.my-games .game')
        page.locator('.my-games .game', has_text=GAMES['trap']['title']).first.click(); page.wait_for_selector('.viewer cg-board'); page.locator('.viewer-analyse .btn.primary').click(); page.wait_for_selector('.rv-idea'); page.wait_for_timeout(500)
        for i, name in enumerate(['ideas', 'game', 'summary']):
            tab(page, i).click(); page.wait_for_timeout(1900 if i == 2 else 600)
            if i == 1: page.locator('.rv-legend-btn').click(); page.wait_for_timeout(200)
            fits(page, f'{lang} {name}'); page.screenshot(path=f'{SHOTS}/rv-{lang}-{name}.png')
        ctx.close()

    check(not errs, f'no page errors {errs[:3]}')
    b.close()

print('\nFAILED: ' + str(len(fails)) if fails else '\nAll good')
for f in fails: print('  - ' + f)
sys.exit(1 if fails else 0)
