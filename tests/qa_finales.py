"""«Finales» in the browser: every map lit with one square won and another held, the real games, the plain maps, the
route and the fog, Desafío (locked, a chapter's round with its clock, the final one), Relámpago, the progress on the account, and nothing off screen on phones, tablets and desktop.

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


def state(pg):
    """What is on the board, once it is drawn (the panel changes a moment before the pieces)."""
    s = pg.evaluate(STATE)
    for _ in range(20):
        pg.wait_for_timeout(35)
        t = pg.evaluate(STATE)
        if t == s: break
        s = t
    return s


def click(pg, sq):
    b = pg.locator('.fn-board cg-board').bounding_box(); u = b['width'] / 8
    pg.mouse.click(b['x'] + (ord(sq[0]) - 97 + .5) * u, b['y'] + (8 - int(sq[1]) + .5) * u)


def btn(pg, text):
    return pg.locator('.fn-panel button', has_text=text)


def prove(pg, slip_at=-1):
    """Play the square (or the real game) to its end with moves that keep the result; `slip_at`: one that does not."""
    slips = n = idle = 0
    pg.evaluate('() => FN.fresh()')
    side = 1 if 'NEGRAS' in pg.locator('.fn-panel h2').inner_text().upper() else 0
    while True:
        s = state(pg)
        h = s['h'].lower()
        if 'demostrada' in h or 'salvada' in h:
            return side, n, slips
        if 'se escapó' in h or 'triple' in h:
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


def begin(pg, shot=''):
    """Desafío waits for the player to start it."""
    if shot: pg.wait_for_timeout(100); pg.screenshot(path=f'{OUT}/{shot}.png')
    pg.locator('.fn-panel .btn.primary:not([disabled])').click(timeout=20000); pg.wait_for_selector('.fn-panel[data-turn]')


def trial(pg, slip=-1):
    """Play a round of Desafío; `slip`: the position to spoil. Returns the score shown."""
    for k in range(6):
        bad = done = idle = 0
        pg.evaluate('() => FN.fresh()')
        while True:
            pg.wait_for_timeout(30)
            if pg.locator('.fn-score').count(): return pg.locator('.fn-score').inner_text()
            s = state(pg)
            h = s['h'].lower()
            if 'posición' not in h: break
            if s['turn'] == 'you' and not pg.locator('.fn-clock.active').count() and state(pg)['turn'] == 'you' and not pg.locator('.fn-clock.active').count(): problems.append('Desafío: no clock running')
            if s['turn'] != 'you': idle += 1
            else:
                side = 1 if 'negras' in s['t'].lower() else 0
                mv = pg.evaluate('([a, t, bad]) => FN.pick(a, t, bad)', [s['at'], side, k == slip and not bad])
                if mv:
                    click(pg, mv[0]); pg.wait_for_timeout(12)
                    if pg.evaluate("() => !!document.querySelector('.fn-board square.selected')"): click(pg, mv[1]); done += 1; idle = 0; bad = 1
                else: idle += 1
            if idle > 700 or done > 260: return f'stuck at {k + 1} ({done} moves, {h})'
        if k == slip and 'se escapó' not in pg.locator('.fn-panel h2').inner_text().lower(): problems.append('Desafío: the slip was not told at the end')
        if k == slip: pg.screenshot(path=f'{OUT}/trial_slip.png')
        elif 'se escapó' in pg.locator('.fn-panel h2').inner_text().lower(): print('   lost:', side, done, pg.locator('.fn-panel').inner_text().replace('\n', ' ')[:260])
        pg.locator('.fn-panel .btn.primary').click()
    pg.wait_for_timeout(60)
    return pg.locator('.fn-score').inner_text() if pg.locator('.fn-score').count() else 'no score'


def whole(pg, n, t=''):
    """Rounds until one is passed whole: this player always keeps the result, but may still go round in circles."""
    for _ in range(6):
        if f'{n} de {n}' in t: break
        btn(pg, 'Otro desafío').click(); begin(pg); t = trial(pg); print('   again:', t)
    return t


key = new_key('finales')
WHO = 'Fin' + key[-8:]   # an account of its own: the progress belongs to the account, not to the repertoire
make_world('Finales QA', key, [('Benko', 'b', [('l1', 'd2d4 g8f6 c2c4 c7c5')])])
FAST = "const st = window.setTimeout; window.setTimeout = (f, t, ...a) => st(f, (t || 0) / (window.__slow || t > 3000 ? 1 : 20), ...a);"
# Trayner does not think for long here
FAST += "const now = performance.now.bind(performance); window.__skip = 0; performance.now = () => now() + window.__skip;"
FAST += "const pm = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, ...a) { if (m && m.ms && window.__puppet) { const [a, b] = window.__puppet; st(() => this.onmessage({ data: { id: m.id, from: m.P.k, to: m.P.k === a ? b : a } }), 5); return; } return pm.call(this, m && m.ms && !window.__slow ? { ...m, ms: 20 } : m, ...a); };"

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
    plain = pg.eval_on_selector_all('.fn-tile.plain', 'e => e.map((x) => x.dataset.map)'); fogged = [x for x in ids if x not in plain]
    print(len(ids), 'maps, plain:', plain)
    if pg.locator('.fn-numeral:not([disabled])').count() or not pg.locator('.fn-final[disabled]').count(): problems.append('Desafío is open from the start')
    if pg.locator('.fn-tile.dark').count() != len(fogged): problems.append('some tile is not grey at the start')
    pg.locator('.fn-trial').scroll_into_view_if_needed(); pg.wait_for_timeout(100); pg.screenshot(path=f'{OUT}/trial_locked.png')
    # the route goes in order and the fog at random, and «Siguiente» follows the way chosen
    name = lambda: pg.locator('.fn-top h1').inner_text()
    names = pg.locator('.fn-tile strong').all_inner_texts()
    btnw = lambda t: pg.locator('.fn-ways .btn', has_text=t)
    btnw('Seguir la ruta').click(); a = name(); pg.locator('.fn-panel [data-next]').click(); b_ = name()
    if [a.lower(), b_.lower()] != [x.lower() for x in names[:2]]: problems.append(f'the route: {a}, {b_}')
    pg.locator('.fn-top .icon-btn').click(); btnw('A la niebla').click(); got = {name()}
    for _ in range(12): before = name(); pg.locator('.fn-panel [data-next]').click(); got.add(name()); problems.extend(['at random: the same one twice running'] if name() == before else [])
    if len(got) < 4: problems.append(f'at random: only {got}')
    pg.locator('.fn-top .icon-btn').click(); btnw('Seguir la ruta').click(); pg.locator('.fn-top .icon-btn').click()
    random.seed(5)
    # hardly anyone fails there: all in sight, playable, and it asks for nothing
    for mid in plain:
        pg.locator(f'.fn-tile[data-map={mid}]').click(); pg.wait_for_selector('.fn-board square.fn-easy', state='attached')
        if pg.locator('.fn-board square.fn-fog').count() or 'sin niebla' not in pg.locator('.fn-panel h2').inner_text().lower() or pg.locator('.fn-case').count() != 3: problems.append(f'{mid}: not in sight')
        pg.screenshot(path=f'{OUT}/plain.png'); pg.locator('.fn-top .icon-btn').click(); pg.wait_for_selector('.fn-tile')
    for i, mid in enumerate(fogged[:3] if QUICK else fogged):
        lessons = pg.locator(f'.fn-tile[data-map={mid}] .fn-zones i').count()
        pg.locator(f'.fn-tile[data-map={mid}]').click(); pg.wait_for_selector('.fn-board square.fn-fog', state='attached')
        if pg.locator('.fn-top .fn-hard').inner_text().strip().lower() != 'dificultad': problems.append(f'{mid}: the difficulty has no name')
        if i == 0: pg.screenshot(path=f'{OUT}/map0.png')
        done = []
        for n in range(4):
            if n == 0:
                q = random.choice(pg.eval_on_selector_all('.fn-board square.fn-fog', 'e => e.map((x) => x.cgKey)')); click(pg, q)
                pg.locator('.fn-panel .fn-b-hold:not([disabled]), .fn-panel .btn.primary:not([disabled])').first.wait_for(timeout=20000)
                if i == 0: pg.screenshot(path=f'{OUT}/bet.png')
                (btn(pg, 'Aguanta') if lessons == 2 else btn(pg, 'Jugar')).click()
            if i == 0 and n == 0: pg.wait_for_timeout(80); pg.screenshot(path=f'{OUT}/play.png')
            r = prove(pg, -1 if any(d[3] for d in done) else 1); done.append((q, 'BN'[r[0]], r[1], r[2]))
            if r[1] < 0: problems.append(f'{mid} {q}: stuck'); pg.screenshot(path=f'{OUT}/stuck.png'); break
            if i == 1 and n == 0: pg.wait_for_timeout(30); pg.screenshot(path=f'{OUT}/end.png')
            if not pg.locator('.fn-panel [data-next]').count(): problems.append(f'{mid}: no way to the next one after a square')
            # straight into the other half; with both, the first button goes on to the next map
            if pg.locator('.fn-panel [data-any]').count(): q = 'otra'; pg.locator('.fn-panel [data-any]').click(); continue
            if pg.locator('.fn-panel .btn.primary[data-next]').count() != 1: problems.append(f'{mid}: lit, and the first button does not go on')
            if i == 0: pg.screenshot(path=f'{OUT}/lit.png')
            btn(pg, 'Ver el mapa').click(); break
        if pg.locator('.fn-panel h2').inner_text().lower() != 'final iluminado': problems.append(f'{mid}: not lit')
        if len(done) != lessons: problems.append(f'{mid}: {len(done)} squares for {lessons}')
        if len({d[1] for d in done}) != lessons or lessons > 2: problems.append(f'{mid}: not one of each')
        if not any(d[3] for d in done): problems.append(f'{mid}: the slip was not caught')
        print(mid, done)
        if i == 0: pg.wait_for_timeout(200); pg.screenshot(path=f'{OUT}/full.png', full_page=False)
        # the real games of the map
        for c in range(3 if i < 3 or not QUICK else 1):
            pg.locator('.fn-case').nth(c).click(); r = prove(pg)
            if r[1] < 0: problems.append(f'{mid} case {c}: stuck'); break
            if i == 0 and c == 0: pg.screenshot(path=f'{OUT}/case.png')
            btn(pg, 'Volver al mapa').click()
        if i == 0:   # going round in circles does not win
            pg.evaluate('() => { window.__puppet = [15, 23]; FN.fresh(); }')   # the black king between h2 and h3
            click(pg, 'h2'); btn(pg, 'Jugar').click(); told = False   # a plain square
            for _ in range(60):
                st = state(pg)
                if 'triple' in st['h'].lower(): told = True; break
                if st['turn'] != 'you': continue
                mv = pg.evaluate('([a, t]) => FN.pick(a, t, false, true)', [st['at'], 0])
                if mv: click(pg, mv[0]); click(pg, mv[1])
                elif 'demostrada' in st['h'].lower(): break
            pg.evaluate('() => { window.__puppet = null; }'); pg.screenshot(path=f'{OUT}/round.png')
            if not told: problems.append(f'three times the same position, and nothing said ({st["h"]})')
            else: btn(pg, 'Volver a esa jugada').click(); btn(pg, 'Dejarlo').click()
        pg.locator('.fn-top .icon-btn').click(); pg.wait_for_selector('.fn-tile')
        if not pg.locator(f'.fn-tile.lit[data-map={mid}] .fn-foil').count(): problems.append(f'{mid}: its tile is not holographic')
        if i == 2:   # the first chapter: its number, and no other
            pg.locator('.fn-trial').scroll_into_view_if_needed(); pg.wait_for_timeout(100); pg.screenshot(path=f'{OUT}/trial_one.png')
            on = pg.locator('.fn-numeral:not([disabled]) b').all_inner_texts()
            if on != ['I'] or not pg.locator('.fn-final[disabled]').count(): problems.append(f'after the first chapter: {on}')
            pg.locator('.fn-numeral[data-trial=lado]').click(); begin(pg, 'trial_ready'); pg.wait_for_timeout(100); pg.screenshot(path=f'{OUT}/trial_play.png')
            t = trial(pg, 1); print('Desafío I:', t)
            if t[:1] not in '01234': problems.append(f'Desafío I with a slip: {t}')
            pg.screenshot(path=f'{OUT}/trial_score.png')
            t = whole(pg, 5)
            if '5 de 5' not in t: problems.append(f'Desafío I: {t}')
            # the clock: out of time, the position is lost
            btn(pg, 'Otro desafío').click(); begin(pg)
            for _ in range(200):
                if state(pg)['turn'] == 'you': break
            pg.evaluate('() => { window.__skip = 125000; }'); pg.wait_for_timeout(250)
            t = pg.locator('.fn-panel').inner_text(); pg.screenshot(path=f'{OUT}/trial_time.png')
            if 'acabó el tiempo' not in t.lower() or pg.locator('.fn-saved i.no').count() != 1: problems.append(f'Desafío: out of time, and it says {t[:80]!r}')
            pg.locator('.fn-top .icon-btn').click(); pg.wait_for_selector('.fn-numeral')
            if not pg.locator('.fn-numeral.won[data-trial=lado]').count(): problems.append('Desafío I: passed, but not shown')
    pg.screenshot(path=f'{OUT}/list1.png')
    if not QUICK:
        pg.locator('.fn-final:not([disabled])').click(); begin(pg); t = trial(pg); print('Desafío final:', t); t = whole(pg, 6, t)
        if '6 de 6' not in t: problems.append(f'Desafío final: {t}')
        btn(pg, 'Todos los mapas').click(); pg.wait_for_selector('.fn-numeral'); pg.locator('.fn-trial').scroll_into_view_if_needed(); pg.wait_for_timeout(100); pg.screenshot(path=f'{OUT}/trial_all.png')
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
    enter_with_key(p2, key, WHO); p2.locator('.tab', has_text='Finales').click(); p2.wait_for_selector('.fn-tile.lit', timeout=8000)
    n1, n2 = pg.evaluate("() => JSON.stringify(Object.entries(localStorage).find(([k]) => k.startsWith('traynsko:endings:') && !k.endsWith('-')))"), p2.locator('.fn-tile.lit').count()
    want = 3 if QUICK else len(fogged)
    if n2 != want: problems.append(f'second device: {n2} maps, not {want}')
    if p2.locator('.fn-tile.lit').count() != want or not p2.locator('.fn-numeral.won[data-trial=lado]').count(): problems.append('second device: the lit maps or Desafío are missing')
    p2.wait_for_timeout(300); p2.screenshot(path=f'{OUT}/desk_list.png')
    p2.locator('.fn-tile').first.click(); p2.wait_for_timeout(700); p2.screenshot(path=f'{OUT}/desk_map.png')
    btn(p2, 'Volver a cubrirlo de niebla').click(); p2.wait_for_timeout(200)
    if p2.locator('.fn-board square.fn-fog').count() == 0: problems.append('the fog did not come back')
    p2.locator('.fn-top .icon-btn').click(); p2.wait_for_selector('.fn-tile')
    if p2.locator('.fn-tile.lit').count() != want: problems.append('putting the fog back put the map out')
    p2.wait_for_timeout(1800)
    # sizes
    for w, h in [(320, 568), (340, 700), (360, 640), (390, 844), (430, 932), (768, 1024), (740, 360), (915, 412), (1024, 768), (1280, 720), (1440, 900), (1920, 1080)]:
        c3 = new_context(b, w, h); p3 = c3.new_page(); enter_with_key(p3, key, WHO)
        p3.locator('.tab[aria-label=Finales]').click(); p3.wait_for_selector('.fn-tile'); p3.wait_for_timeout(200)
        over = p3.evaluate("() => { const s = document.querySelector('.fn-page').closest('.screen'); return [s.scrollWidth - s.clientWidth, document.scrollingElement.scrollWidth - innerWidth]; }")
        tabs = p3.evaluate("() => [...document.querySelectorAll('.tab')].map((t) => t.getBoundingClientRect()).filter((r) => r.right > innerWidth + 1 || r.left < -1).length")
        cut = p3.evaluate("() => [...document.querySelectorAll('.fn-ways .btn span, .fn-ways small, .fn-numeral, .fn-final, .fn-tile strong')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.innerText)")
        if cut: problems.append(f'{w}x{h}: cut {cut[:3]}')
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
        if tag in ('320x568', '340x700', '740x360', '768x1024', '1280x720'): p3.screenshot(path=f'{OUT}/s{tag}.png')
        c3.close()
    # the words of every language fit, on the list and after a square
    for lang in ['es', 'en', 'ca', 'fr', 'de', 'it', 'ro']:
        for w, h in [(320, 640), (390, 844)]:
            c4 = new_context(b, w, h, locale=lang, storage_state=ctx.storage_state()); p4 = c4.new_page(); p4.on('pageerror', lambda e: errors.append(str(e))); p4.goto(BASE); p4.wait_for_timeout(700)
            if p4.locator('.portal .world-card').count(): p4.locator('.portal .world-card').first.click()
            p4.wait_for_selector('.tabs'); p4.locator('.tab').nth(2).click(); p4.wait_for_selector('.fn-tile'); p4.wait_for_timeout(200)
            bad = p4.evaluate('''() => { const s = document.querySelector('.fn-page').closest('.screen');
              const out = [...document.querySelectorAll('.fn-ways .btn, .fn-numeral, .fn-final, .fn-tile, .fn-trial, .fn-group-head h2')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText.slice(0, 40));
              return { lang: document.documentElement.lang, side: s.scrollWidth - s.clientWidth, out }; }''')
            if bad['lang'] != lang or bad['side'] > 0 or bad['out']: problems.append(f'{lang} {w}: {bad}')
            if w == 390 and lang in ('de', 'fr'): p4.locator('.fn-trial').scroll_into_view_if_needed(); p4.wait_for_timeout(100); p4.screenshot(path=f'{OUT}/trial_{lang}.png')
            c4.close()
    b.close()
print('errors', errors)
for x in problems: print('PROBLEM', x)
sys.exit(1 if problems or errors else 0)
