"""«Mis partidas» in the Atlas: the parchment goes to the section (also on phones, with a long collection), the 5 newest
and «Ver todas», the viewer, deleting, the old #games link, the header in every language, and «Ver partida» at the end
of a game in Entrenar.
Run `DEV_FAKE_LICHESS=1 DEV_AUTO_APPROVE=1 npm run dev` first."""
import os, sys, time
from playwright.sync_api import sync_playwright
from qa_util import BASE, account, api, begin, enter_with_key, make_world, new_context, new_key, play

SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/qa'
os.makedirs(SHOTS, exist_ok=True)
fails = []
def check(cond, msg):
    print(('ok   ' if cond else 'FAIL ') + msg, flush=True)
    if not cond: fails.append(msg)

# 40 lines in two chapters: the section is far below
firsts = ['a2a3', 'a2a4', 'b2b3', 'b2b4', 'c2c3', 'c2c4', 'd2d3', 'd2d4', 'e2e3', 'e2e4', 'f2f3', 'f2f4', 'g2g3', 'g2g4', 'h2h3', 'h2h4', 'g1f3', 'g1h3', 'b1c3', 'b1a3']
key = new_key('games')
make_world('Games QA', key, [('Benko', 'b', [(f'a{i}', f'{m} g8f6') for i, m in enumerate(firsts)]), ('Grünfeld', 'b', [(f'b{i}', f'{m} g7g6') for i, m in enumerate(firsts)])])
me = account('QA')
tok = api('POST', 'enter', {'password': key}, user=me)['entries'][0]['token']
reps = api('GET', 'content', token=tok, user=me)['reps']
def add(i):
    r = reps[i % 2]
    return api('POST', 'games', {'player': 'QA', 'game': {
        'repId': r['id'], 'repName': r['name'], 'lineId': 'a0', 'lineEvent': r['name'], 'lineWhite': f'Partida {i}', 'lineBlack': '?', 'userColor': 'b',
        'botId': 'tormenta', 'botName': 'GM J.K. Duda', 'botElo': 2300, 'result': ['0-1', '1-0', '1/2-1/2'][i % 3], 'termination': 'Abandono', 'timeControl': '600+5',
        'sans': ['e4', 'Nf6', 'e5', 'Nd5'], 'clocks': [600000] * 4, 'linePlies': 2, 'lineErrors': i % 2}}, token=tok, user=me)
for i in range(12): add(i); time.sleep(.01)   # two in the same millisecond have no order

TOP = "() => { const s = document.querySelector('.my-games').getBoundingClientRect(), p = document.querySelector('.my-games').closest('.screen'); return { top: s.top - p.getBoundingClientRect().top, end: Math.abs(p.scrollTop + p.clientHeight - p.scrollHeight) < 3, seen: s.top < innerHeight - 120, scroll: p.scrollTop }; }"

with sync_playwright() as p:
    b = p.chromium.launch()
    for w, h in [(393, 760), (320, 568), (820, 1180), (740, 360), (1280, 800)]:
        tag = f'{w}x{h}'
        ctx = new_context(b, w, h); page = ctx.new_page()
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        calls = []; page.on('request', lambda r: calls.append(r.url) if '/api/games' in r.url else None)
        enter_with_key(page, key)
        check(page.locator('.tab').count() == 6 and page.locator('.tab', has_text='Partidas').count() == 0, f'{tag}: six tabs, no Partidas')
        page.locator('.tab').nth(4).click(); page.wait_for_selector('.acard-grid'); page.wait_for_timeout(700)
        check(not calls, f'{tag}: the log is not read until it is needed')
        o = page.evaluate("""() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const a = r('.scroll-btn'), t = r('.atlas-title h1'), l = r('.atlas-title .lede');
          return { over: document.scrollingElement.scrollWidth - innerWidth, right: innerWidth - a.right, touch: a.left < t.left + document.querySelector('.atlas-title > div').scrollWidth && a.top < t.bottom && t.right > a.left, h: a.height, under: l.top >= a.bottom }; }""")
        check(o['over'] <= 0 and o['right'] >= 8 and not o['touch'] and o['h'] >= 44 and o['under'], f'{tag}: parchment at the right of the title {o}')
        page.screenshot(path=f'{SHOTS}/games-top-{tag}.png')
        page.locator('.scroll-btn').click(); page.wait_for_selector('.my-games .game-list'); page.wait_for_timeout(1800)
        m = page.evaluate(TOP)
        check(m['seen'] and (abs(m['top']) < 30 or m['end']) and m['scroll'] > 500, f'{tag}: the parchment goes to the section {m}')
        page.screenshot(path=f'{SHOTS}/games-section-{tag}.png')
        check(page.locator('.my-games .game').count() == 5, f'{tag}: the 5 newest')
        check('Partida 11' in page.locator('.my-games .game').first.inner_text(), f'{tag}: the newest first')
        page.locator('.my-games .chip', has_text='Benko').click(); page.wait_for_timeout(150)
        check('(6)' in page.locator('.game-more').inner_text(), f'{tag}: «Ver todas» counts the chapter')
        page.locator('.my-games .chip').first.click(); page.locator('.game-more').click(); page.wait_for_timeout(200)
        check(page.locator('.my-games .game').count() == 12 and page.locator('.game-more').count() == 0, f'{tag}: «Ver todas»')
        page.locator('.my-games .game').nth(2).click(); page.wait_for_selector('.viewer cg-board')
        check('Partida 9' in page.locator('.viewer-title').inner_text(), f'{tag}: the viewer opens it')
        page.keyboard.press('Escape'); page.wait_for_timeout(200)
        check(page.locator('.viewer').count() == 0 and page.evaluate(TOP)['scroll'] > 500, f'{tag}: closed, same place')
        check(not errs, f'{tag}: no page errors {errs[:2]}')
        ctx.close()

    # deleting, reopening the Atlas, the old link, languages
    ctx = new_context(b, 393, 760); page = ctx.new_page(); enter_with_key(page, key)
    page.locator('.tab').nth(4).click(); page.locator('.scroll-btn').click(); page.wait_for_selector('.my-games .game')
    page.locator('.my-games .game').first.click(); page.wait_for_selector('.viewer cg-board')
    page.locator('.viewer-actions button').last.click(); page.locator('.viewer .confirm .btn.danger').click(); page.wait_for_timeout(900)
    check(page.locator('.viewer').count() == 0 and page.locator('.my-games .tally b').first.inner_text() == '11', 'deleted: the viewer closes and the list is read again')
    page.locator('.tab').nth(0).click(); page.locator('.tab').nth(4).click(); page.wait_for_timeout(900)
    check(page.evaluate(TOP)['scroll'] == 0, 'opening the Atlas again: at its top')
    page.goto('about:blank'); page.goto(BASE + '/#games'); page.wait_for_timeout(1200)
    if page.locator('.portal .world-card').count(): page.locator('.portal .world-card', has_text='Games QA').first.click()
    page.wait_for_selector('.my-games .game'); page.wait_for_timeout(1500)
    m = page.evaluate(TOP); check(m['seen'] and m['scroll'] > 500, f'old link #games: on the section {m}')
    for lang in ['es', 'en', 'ca', 'fr', 'de', 'it', 'ro']:
        for w in [320, 360, 393]:
            c2 = new_context(b, w, 740, locale=lang, storage_state=ctx.storage_state()); q = c2.new_page(); q.goto(BASE); q.wait_for_timeout(700)
            if q.locator('.portal .world-card').count(): q.locator('.portal .world-card', has_text='Games QA').first.click()
            q.wait_for_selector('.tabs'); q.locator('.tab').nth(4).click(); q.wait_for_selector('.scroll-btn'); q.wait_for_timeout(300)
            r = q.evaluate("""() => { const a = document.querySelector('.scroll-btn').getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(document.querySelector('.atlas-title h1')); const t = rg.getBoundingClientRect();
              const ls = [...document.querySelectorAll('.tab span')].filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.getBoundingClientRect());
              return { lang: document.documentElement.lang, text: document.querySelector('.scroll-btn').innerText, gap: a.left - t.right, side: document.scrollingElement.scrollWidth - innerWidth, right: innerWidth - a.right, named: ls.length, touch: ls.some((l, i) => i && l.left < ls[i - 1].right + 2) }; }""")
            check(r['lang'] == lang and r['gap'] >= 6 and r['side'] <= 0 and r['right'] >= 8 and not r['touch'], f'{lang} {w}: header and tabs {r}')
            c2.close()
    ctx.close()

    # Entrenar: finish a game, save it, «Ver partida» opens that very game, and closing it returns to the result
    ctx = new_context(b, 393, 760); page = ctx.new_page(); enter_with_key(page, key)
    begin(page); page.wait_for_timeout(1500); before = page.locator('.tab.active').inner_text()
    for mv in ('g8f6', 'g7g6'): play(page, mv, touch=True)   # the line is one or the other
    page.locator('.train .actions button', has_text='Abandonar').or_(page.locator('.train .actions button[aria-label*="bandonar"]')).first.click(timeout=15000)
    page.locator('.train button', has_text='Sí, abandonar').click()
    page.wait_for_selector('.save-ask', timeout=15000)
    page.locator('.save-ask').get_by_role('button', name='Guardar', exact=True).click()
    page.locator('.save-ask').get_by_role('button', name='Ver partida').click(); page.wait_for_selector('.viewer cg-board')
    page.wait_for_timeout(400); page.screenshot(path=f'{SHOTS}/games-after-game.png')
    page.locator('.viewer-head [aria-label=Cerrar]').click(); page.wait_for_timeout(300)
    check(page.locator('.save-ask').count() == 1 and page.locator('.tab.active').inner_text() == before, 'Entrenar: «Ver partida» opens it over the result, and closing returns there')
    ctx.close(); b.close()

print('PROBLEMS:' if fails else 'ALL OK', fails or '')
sys.exit(1 if fails else 0)
