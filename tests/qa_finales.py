"""«Finales» in the browser: every map opened by proving squares with both sides and the three levels, a real game,
Relámpago, the progress on the account, and nothing off screen on phones, tablets and desktop.

Run against `npm run dev` (DEV_FAKE_LICHESS=1):  python3 tests/qa_finales.py [outdir] [--quick]
"""
import os, random, subprocess, sys
from playwright.sync_api import sync_playwright
from qa_util import BASE, account, api, enter_with_key, make_world, new_context, new_key

OUT = next((a for a in sys.argv[1:] if not a.startswith('-')), '/tmp/qa_finales')
QUICK = '--quick' in sys.argv
os.makedirs(OUT, exist_ok=True)
CHROME = os.environ.get('CHROME')
problems, errors = [], []

# where the pieces are comes from the page; the moves, from the same engine bundled for this check
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENGINE = subprocess.check_output(['npx', 'esbuild', 'tests/harness/finales.ts', '--bundle', '--format=iife', '--global-name=FN', '--log-level=error'], cwd=ROOT).decode()

STATE = '''() => {
  const w = document.querySelector('.fn-board cg-board'); if (!w) return null;
  const b = w.getBoundingClientRect(), u = b.width / 8, out = {};
  for (const p of w.querySelectorAll('piece:not(.ghost):not(.fading)')) {
    const q = p.cgKey, [color, role] = p.className.split(' ');
    out[(color === 'white' ? { king: 'K', rook: 'R', pawn: 'p', queen: 'Q' } : { king: 'k', rook: 'r' })[role]] = q;
  }
  const t = document.querySelector('.fn-panel').innerText;
  return { at: out, h: (document.querySelector('.fn-panel h2') || {}).innerText || '', t, turn: document.querySelector('.fn-panel').dataset.turn };
}'''


def click(pg, sq):
    b = pg.locator('.fn-board cg-board').bounding_box(); u = b['width'] / 8
    pg.mouse.click(b['x'] + (ord(sq[0]) - 97 + .5) * u, b['y'] + (8 - int(sq[1]) + .5) * u)


def btn(pg, text):
    return pg.locator('.fn-panel button', has_text=text)


def prove(pg, slip_at=-1):
    """Play the square (or the real game) to its end with moves that keep the result; `slip_at`: one that does not."""
    slips = n = idle = 0
    side = 1 if 'NEGRAS' in pg.locator('.fn-panel h2').inner_text().upper() else 0
    while True:
        pg.wait_for_timeout(40)
        s = pg.evaluate(STATE)
        h = s['h'].lower()
        if 'demostrada' in h or 'salvada' in h:
            return side, n, slips
        if 'se escapó' in h:
            slips += 1; btn(pg, 'Volver a esa jugada').click(); continue
        mv = pg.evaluate('([a, t, bad]) => FN.pick(a, t, bad)', [s['at'], side, slip_at >= 0 and n >= slip_at and not slips]) if s['turn'] == 'you' else None
        if not mv:
            idle += 1
            if idle > 400: return side, -1, slips
            continue
        click(pg, mv[0]); pg.wait_for_timeout(15)
        if not pg.evaluate("() => !!document.querySelector('.fn-board square.selected')"):
            idle += 1
            if idle > 400: return side, -1, slips
            continue
        idle = 0; click(pg, mv[1]); n += 1


key = new_key('finales')
WHO = 'Fin' + key[-8:]   # an account of its own: the progress belongs to the account, not to the repertoire
make_world('Finales QA', key, [('Benko', 'b', [('l1', 'd2d4 g8f6 c2c4 c7c5')])])
FAST = "const st = window.setTimeout; window.setTimeout = (f, t, ...a) => st(f, (t || 0) / (window.__slow ? 1 : 20), ...a);"

with sync_playwright() as p:
    b = p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
    ctx = new_context(b, 390, 844)
    ctx.add_init_script(FAST)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'favicon' not in m.text else None)
    enter_with_key(pg, key, WHO)
    pg.add_script_tag(content=ENGINE + ';window.FN = FN;')
    pg.locator('.tab', has_text='Finales').click(); pg.wait_for_selector('.fn-tile')
    pg.screenshot(path=f'{OUT}/list0.png')
    ids = pg.eval_on_selector_all('.fn-tile', 'e => e.map((x) => x.dataset.map)')
    print(len(ids), 'maps')
    random.seed(5)
    for i, mid in enumerate(ids[:3] if QUICK else ids):
        pg.locator(f'.fn-tile[data-map={mid}]').click(); pg.wait_for_selector('.fn-board square.fn-fog', state='attached')
        pg.locator('#fn-level button').nth(i % 3).click()
        if i == 0: pg.screenshot(path=f'{OUT}/map0.png')
        done = []
        for n in range(14):
            fog = pg.eval_on_selector_all('.fn-board square.fn-fog', 'e => e.map((x) => x.cgKey)')
            if not fog: break
            q = random.choice(fog); click(pg, q)
            btn(pg, 'Aguanta').wait_for()
            if i == 0 and n == 0: pg.screenshot(path=f'{OUT}/bet.png')
            pg.wait_for_selector('.fn-panel .fn-b-hold:not([disabled])', timeout=20000)
            btn(pg, 'Cae' if n % 2 else 'Aguanta').click()
            if i == 0 and n == 0: pg.wait_for_timeout(80); pg.screenshot(path=f'{OUT}/play.png')
            r = prove(pg, 1 if n == 0 else -1); done.append((q, 'BN'[r[0]], r[1], r[2]))
            if r[1] < 0: problems.append(f'{mid} {q}: stuck'); pg.screenshot(path=f'{OUT}/stuck.png'); break
            if i == 1 and n == 0: pg.wait_for_timeout(30); pg.screenshot(path=f'{OUT}/end.png')
            pg.locator('.fn-panel .btn.primary').click()
        t = pg.locator('.fn-panel h2').inner_text()
        if t.lower() != 'mapa completo': problems.append(f'{mid}: not cleared ({t})')
        if not any(d[3] for d in done): problems.append(f'{mid}: the slip was not caught')
        print(mid, 'FMD'[i % 3], done)
        if i == 0: pg.wait_for_timeout(200); pg.screenshot(path=f'{OUT}/full.png', full_page=False)
        # the real games of the map
        for c in range(3 if i < 3 or not QUICK else 1):
            pg.locator('.fn-case').nth(c).click(); r = prove(pg)
            if r[1] < 0: problems.append(f'{mid} case {c}: stuck'); break
            if i == 0 and c == 0: pg.screenshot(path=f'{OUT}/case.png')
            btn(pg, 'Volver al mapa').click()
        pg.locator('.fn-top .icon-btn').click(); pg.wait_for_selector('.fn-tile')
    pg.screenshot(path=f'{OUT}/list1.png')
    # Relámpago
    pg.locator('button', has_text='Relámpago').click(); pg.wait_for_selector('.fn-b-hold')
    pg.screenshot(path=f'{OUT}/flash.png')
    for n in range(40):
        if pg.locator('.fn-score').count(): break
        if btn(pg, 'Seguir').count(): pg.screenshot(path=f'{OUT}/flash_no.png'); btn(pg, 'Seguir').click()
        elif pg.locator('.fn-b-hold').count(): pg.locator('.fn-b-hold' if n % 2 else '.fn-b-win').click()
        pg.wait_for_timeout(60)
    print(pg.locator('.fn-panel').inner_text().replace('\n', ' '))
    pg.screenshot(path=f'{OUT}/flash_end.png')
    pg.wait_for_timeout(1500)
    # the account has it: another device sees the same
    c2 = new_context(b, 1280, 800); p2 = c2.new_page(); p2.on('pageerror', lambda e: errors.append(str(e)))
    enter_with_key(p2, key, WHO); p2.locator('.tab', has_text='Finales').click(); p2.wait_for_selector('.fn-tile.full', timeout=8000)
    n1, n2 = pg.evaluate("() => JSON.stringify(Object.entries(localStorage).find(([k]) => k.startsWith('traynsko:endings:') && !k.endsWith('-')))"), p2.locator('.fn-tile.full').count()
    want = 3 if QUICK else len(ids)
    if n2 != want: problems.append(f'second device: {n2} maps, not {want}')
    p2.wait_for_timeout(300); p2.screenshot(path=f'{OUT}/desk_list.png')
    p2.locator('.fn-tile').first.click(); p2.wait_for_timeout(700); p2.screenshot(path=f'{OUT}/desk_map.png')
    btn(p2, 'Volver a cubrirlo de niebla').click(); p2.wait_for_timeout(200)
    if p2.locator('.fn-board square.fn-fog').count() == 0: problems.append('the fog did not come back')
    p2.wait_for_timeout(1800)
    # sizes
    for w, h in [(320, 568), (340, 700), (360, 640), (390, 844), (430, 932), (768, 1024), (740, 360), (915, 412), (1024, 768), (1280, 720), (1440, 900), (1920, 1080)]:
        c3 = new_context(b, w, h); p3 = c3.new_page(); enter_with_key(p3, key, WHO)
        p3.locator('.tab[aria-label=Finales]').click(); p3.wait_for_selector('.fn-tile'); p3.wait_for_timeout(200)
        over = p3.evaluate("() => { const s = document.querySelector('.fn-page').closest('.screen'); return [s.scrollWidth - s.clientWidth, document.scrollingElement.scrollWidth - innerWidth]; }")
        tabs = p3.evaluate("() => [...document.querySelectorAll('.tab')].map((t) => t.getBoundingClientRect()).filter((r) => r.right > innerWidth + 1 || r.left < -1).length")
        p3.locator('.fn-tile').nth(3).click(); p3.wait_for_timeout(500)
        m = p3.evaluate("() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.x, b.y, b.width, b.height, b.bottom, b.right].map(Math.round); }; const s = document.querySelector('.fn-page').closest('.screen'); return { b: r('.fn-board cg-board'), p: r('.fn-panel'), over: s.scrollWidth - s.clientWidth }; }")
        fog = p3.eval_on_selector_all('.fn-board square.fn-fog', 'e => e.map((x) => x.cgKey)')
        q = None
        if fog: q = fog[len(fog) // 2]
        else: q = p3.eval_on_selector_all('.fn-board square.fn-hold', 'e => e.map((x) => x.cgKey)')[0]
        click(p3, q); p3.wait_for_timeout(200)
        a = p3.locator('.fn-panel .btn').first.bounding_box()
        nav = 58 if w < 900 and h > w else 0
        tag = f'{w}x{h}'
        if any(x > 0 for x in over) or m['over'] > 0: problems.append(f'{tag}: scrolls sideways {over} {m["over"]}')
        if tabs: problems.append(f'{tag}: {tabs} tabs off screen')
        if abs(m['b'][2] - m['b'][3]) > 1 or m['b'][2] < 150: problems.append(f'{tag}: board {m["b"]}')
        if m['b'][4] > h - nav: problems.append(f'{tag}: board below the fold {m["b"]}')
        if a and a['y'] + a['height'] > h - nav + 1: problems.append(f'{tag}: the answer buttons are below the fold ({a["y"] + a["height"]:.0f} of {h - nav})')
        print(tag, 'board', m['b'][2], 'buttons end', round(a['y'] + a['height']), 'of', h - nav)
        if tag in ('340x700', '740x360', '768x1024', '1280x720'): p3.screenshot(path=f'{OUT}/s{tag}.png')
        c3.close()
    b.close()
print('errors', errors)
for x in problems: print('PROBLEM', x)
sys.exit(1 if problems or errors else 0)
