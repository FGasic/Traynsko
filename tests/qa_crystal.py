# «Cristalizar PGN» (demo) in the browser: a working PGN uploaded to a new repertoire, offered for cristalising; the
# games and colour, the player's moves, the selection by branch (masters and Lichess simulated: one line for each
# branch, similar variants folded, the lines set aside, the target, by hand), the lines saved as chapters; decisions
# kept on the device; phones.
# Run `DEV_FAKE_LICHESS=1 DEV_AUTO_APPROVE=1 npm run dev` first. Optional 2nd argument: another PGN to cristalise
# (default: tests/fixtures/crystal-study.pgn).
import os, random, re, string, sys
from playwright.sync_api import sync_playwright
from qa_util import BASE, new_context, sign_in

SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/qa'
PGN = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), 'fixtures', 'crystal-study.pgn')
os.makedirs(SHOTS, exist_ok=True)
fails = []
def check(cond, what):
    print(('ok   ' if cond else 'FAIL ') + what)
    if not cond: fails.append(what)
TAG = ''.join(random.choices(string.ascii_uppercase + string.digits, k=4))
big = PGN.endswith('contra_KID.pgn')


def open_crystal(page, name):
    """A new repertoire, its PGN uploaded, and «Probar Cristalización (versión demo)»."""
    page.locator('.new-card').click()
    page.fill('#own-name', name); page.locator('#own-color button', has_text='Blancas').click()
    page.get_by_role('button', name='Crear repertorio').click()
    page.wait_for_selector('#imp-text', timeout=15000)
    page.set_input_files('.import-sheet input[type=file]', PGN)
    page.wait_for_selector('.crystal-demo button:not([disabled])', timeout=30000)
    if big:
        check('variantes' in page.locator('.gate-body .notice').inner_text() and page.locator('.imp-list').count() == 0, 'a working PGN this big is warned about before the slow import')
    page.locator('.crystal-demo').get_by_role('button', name='Probar Cristalización').click()
    page.wait_for_selector('.crystal-game', timeout=60000)


def step(page, label):
    page.locator('.crystal-step', has_text=label).click(); page.wait_for_timeout(400)


with sync_playwright() as p:
    b = p.chromium.launch()
    errors = []
    ctx = new_context(b, 1280, 900)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    sign_in(page, f'Cri{TAG}')
    open_crystal(page, 'Cristal QA')

    # 1. material
    games = page.locator('.crystal-game').count()
    check(games == (21 if big else 5), f'material: the games of the file ({games})')
    check(page.locator('#cry-color button[aria-checked="true"], #cry-color button.active').first.inner_text().strip() == 'Blancas', 'material: the colour guessed (White)')
    check(page.locator('.crystal-game', has_text='partida modelo').count() >= 1, 'material: a real game is tagged as a model game')
    n0 = int(page.locator('.crystal-count b').inner_text())
    check(n0 > 0, f'material: lines left with the defaults ({n0})')
    page.screenshot(path=f'{SHOTS}/c01-material.png')
    if not big:
        page.locator('.crystal-game', has_text='Contra Na6').locator('input').click(); page.wait_for_timeout(300)
        n1 = int(page.locator('.crystal-count b').inner_text())
        check(n1 < n0, f'material: a game left out takes its lines out ({n0} → {n1})')
        page.locator('.crystal-game', has_text='Contra Na6').locator('input').click(); page.wait_for_timeout(300)

    # 2. the player's moves
    step(page, 'Tus jugadas')
    ch = page.locator('.crystal-choice').count()
    check(ch >= 3, f'own moves: positions with several moves of the player ({ch})')
    check(page.locator('.crystal-choice .chip.active').count() == ch, 'own moves: one chosen in each')
    if not big:
        first = page.locator('.crystal-choice').filter(has_text='b4').first
        first.locator('.chip', has_text='b4').click(); page.wait_for_timeout(300)
        check('b4' in first.locator('.chip.active').inner_text(), 'own moves: another move chosen')
        first.locator('.chip', has_text='Ne1').click(); page.wait_for_timeout(300)
    page.screenshot(path=f'{SHOTS}/c02-own.png')

    # 3. the selection by branch: one line for each (before asking, from the file's lines), then masters and Lichess (simulated)
    step(page, 'Selección')
    chosen = lambda: int(page.locator('.crystal-count b').inner_text())
    c0 = chosen()
    check(0 < c0 <= 15 and page.locator('.crystal-branch.on').count() == c0, f'selection: before asking, one line for each branch ({c0})')
    funnel = page.locator('.crystal-funnel').inner_text()
    check('partida' in funnel and 'rama' in funnel and funnel.count('→') == 4, f'selection: the funnel from games to branches ({funnel!r})')
    head = page.locator('.crystal-branch h3').first.inner_text().lower()
    check(head.startswith('si juega') or head.startswith('línea principal'), f'selection: each branch named after the rival\'s reply ({head.splitlines()[0]})')
    page.get_by_role('button', name='Consultar Maestros y Lichess').click()
    page.wait_for_function("() => [...document.querySelectorAll('.crystal-body button')].some((b) => /Consultado|Seguir consultando/.test(b.textContent))", timeout=300000)
    page.wait_for_timeout(500)
    c1 = chosen()
    check(0 < c1 <= 15 and page.locator('.crystal-branch.on').count() == c1, f'selection: about the target (15), one line for each branch ({c1})')
    reasons = page.locator('.crystal-reason').count()
    check(reasons > 0, f'selection: lines with their reasons ({reasons})')
    page.screenshot(path=f'{SHOTS}/c03-select.png')
    # the target
    page.get_by_role('button', name='Más líneas').click(); page.wait_for_timeout(400)
    check(page.locator('.crystal-stepper b').inner_text() == '20' and chosen() >= c1, f'selection: a bigger target, more branches if there are ({chosen()})')
    page.get_by_role('button', name='Menos líneas').click(); page.wait_for_timeout(400)
    check(chosen() == c1, 'selection: back to 15')
    # by hand: a line out, a similar variant in
    page.locator('.crystal-branch .crystal-line.on input').first.click(); page.wait_for_timeout(300)
    check(chosen() == c1 - 1, 'selection: a proposed line taken out')
    page.locator('.crystal-branch .crystal-line.on input').first.click(); page.wait_for_timeout(300)
    check(chosen() == c1 - 2, 'selection: another one out')
    with_alts = page.locator('.crystal-branch').filter(has=page.locator('details.crystal-more'))
    if with_alts.count():
        d = with_alts.first.locator('details.crystal-more')
        d.locator('summary').click(); page.wait_for_timeout(300)
        d.locator('.crystal-line input').first.click(); page.wait_for_timeout(300)
        check(chosen() == c1 - 1, 'selection: a similar variant put in (swapped for the line proposed)')
        d.locator('.crystal-line input').first.click(); page.wait_for_timeout(300)
    aside = page.locator('details.crystal-aside')
    if aside.count():
        aside.locator('summary').click(); page.wait_for_timeout(300)
        n_a = aside.locator('.crystal-line').count()
        aside.locator('.crystal-line input').first.click(); page.wait_for_timeout(300)
        check(n_a > 0 and aside.locator('.crystal-line.on').count() == 1, f'selection: a line of a reply that does not count put in by hand ({n_a} set aside)')
        aside.locator('.crystal-line input').first.click(); page.wait_for_timeout(300)
    # the two taken out go back in
    for i in range(2):
        page.locator('.crystal-branch:not(.on) .crystal-line input').first.click(); page.wait_for_timeout(300)
    check(chosen() == c1, 'selection: back to the proposal')
    # «Descartar»: the variation out of the tree
    step(page, 'Material'); n_before = chosen(); step(page, 'Selección')
    page.locator('.crystal-line.on').last.get_by_role('button', name='Descartar').click(); page.wait_for_timeout(600)
    step(page, 'Material'); n_mat = chosen()
    check(n_mat < n_before, f'«Descartar» takes the variation out of the tree ({n_before} → {n_mat})')

    # decisions kept on the device: reload, upload again, resume
    page.reload(); page.wait_for_selector('.lm-toolbar, .own-bar', timeout=15000)
    page.locator('.own-actions').get_by_role('button', name='Añadir líneas').click()
    page.wait_for_selector('#imp-text', timeout=10000)
    page.set_input_files('.import-sheet input[type=file]', PGN)
    page.wait_for_selector('.crystal-demo button:not([disabled])', timeout=30000)
    page.locator('.crystal-demo').get_by_role('button', name='Probar Cristalización').click()
    page.wait_for_selector('.crystal-game', timeout=60000)
    check(page.locator('.notice', has_text='Sigues donde lo dejaste').count() == 1 and chosen() == n_mat, 'the same file again: where it was left')

    # 4. save
    step(page, 'Selección')
    page.get_by_role('button', name='Consultar Maestros y Lichess').click()
    page.wait_for_function("() => [...document.querySelectorAll('.crystal-body button')].some((b) => /Consultado|Seguir consultando/.test(b.textContent))", timeout=300000)
    page.wait_for_timeout(500)
    save_btn = page.locator('.crystal .sheet-foot .btn.primary')
    on = int(re.search(r'Guardar (\d+)', save_btn.inner_text()).group(1))
    check(0 < on <= 16, f'save: the lines chosen ({on})')
    chapters = page.locator('.crystal-chapters li').count()
    check(1 <= chapters <= 10, f'save: chapters ({chapters}: {page.locator(".crystal-chapters li b").all_inner_texts()[:4]})')
    page.screenshot(path=f'{SHOTS}/c04-save.png')
    label = save_btn.inner_text()
    save_btn.click()
    page.wait_for_selector('.crystal', state='detached', timeout=20000); page.wait_for_timeout(1200)
    shown = page.locator('.own-count b').inner_text()
    check(int(shown) == on, f'saved: {shown} lines in the repertoire ({label})')
    check(page.evaluate("() => localStorage.getItem('traynsko:crystal')") is None, 'saved: the decisions on the device are gone')
    page.screenshot(path=f'{SHOTS}/c05-library.png', full_page=True)

    # phones: every step fits
    for (w, h) in [(390, 844), (360, 740)]:
        c = new_context(b, w, h)
        pg = c.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        sign_in(pg, f'Cm{w}{TAG}')
        open_crystal(pg, f'Cristal {w}')
        for lab in ['Material', 'Tus jugadas', 'Selección']:
            if lab != 'Material':
                pg.locator('.crystal-step', has_text=lab).click() if pg.locator('.crystal-step', has_text=lab).count() else pg.locator('.crystal .sheet-foot .btn.primary').click()
                pg.wait_for_timeout(400)
            sw = pg.evaluate("() => document.querySelector('.crystal').scrollWidth - document.querySelector('.crystal').clientWidth")
            check(sw <= 1, f'{w}px: «{lab}» fits ({sw})')
            pg.screenshot(path=f'{SHOTS}/c1{w}-{lab.split()[0].lower()}.png')
        c.close()

    check(not errors, f'no page errors ({errors[:2]})')
    b.close()

print(f'crystal browser checks: {len(fails)} failed')
sys.exit(1 if fails else 0)
