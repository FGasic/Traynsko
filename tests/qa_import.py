# Uploading a repertoire from a PGN: the traditional import leads, «Cristalización (versión demo)» is a quiet block at the bottom.
# Run `DEV_FAKE_LICHESS=1 DEV_AUTO_APPROVE=1 npm run dev` first. Exit code 1 on failure.
import os, random, string, sys, tempfile
from playwright.sync_api import sync_playwright
from qa_util import new_context, sign_in

HERE = os.path.dirname(__file__)
SMALL = os.path.join(HERE, 'fixtures', 'benko-negras.pgn')
TAG = ''.join(random.choices(string.ascii_uppercase + string.digits, k=4))
fails = []


def check(cond, what):
    print(('ok   ' if cond else 'FAIL ') + what, flush=True)
    if not cond: fails.append(what)


def big_pgn():
    """More than three times the line limit in games (a working PGN): random legal games, one per [Event]."""
    import json, subprocess
    out = os.path.join(tempfile.gettempdir(), 'qa-import-big.pgn')
    if not os.path.exists(out):
        js = """
        import { Chess } from 'chess.js';
        let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
        const out = [];
        for (let g = 0; g < 260; g++) {
          const game = new Chess(); const sans = [];
          for (let ply = 0; ply < 18 && !game.isGameOver(); ply++) { const m = game.moves(); const s = m[Math.floor(rnd() * m.length)]; game.move(s); sans.push(s); }
          out.push(`[Event "Gen ${g}"]\\n[White "A"]\\n[Black "B"]\\n\\n` + sans.map((s, i) => (i % 2 ? '' : `${i / 2 + 1}. `) + s).join(' ') + ' *\\n');
        }
        process.stdout.write(out.join('\\n'));
        """
        root = os.path.dirname(HERE)
        open(os.path.join(root, '.dev', 'qa-import-gen.mjs'), 'w').write(js)
        open(out, 'w').write(subprocess.check_output(['node', os.path.join('.dev', 'qa-import-gen.mjs')], cwd=root).decode())
    return out


def new_repertoire(page, name):
    page.locator('.new-card').click()
    page.fill('#own-name', name); page.locator('#own-color button', has_text='Negras').click()
    page.get_by_role('button', name='Crear repertorio').click()
    page.wait_for_selector('#imp-text', timeout=15000)


def y(page, sel):
    return page.locator(sel).first.bounding_box()['y']


with sync_playwright() as p:
    b = p.chromium.launch()
    errors = []
    ctx = new_context(b, 1280, 900)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    sign_in(page, f'Imp{TAG}')

    # 1. the way in: a small PGN
    new_repertoire(page, 'Import QA')
    demo = page.locator('.crystal-demo')
    check(demo.count() == 1 and 'versión demo' in demo.inner_text(), 'the PGN screen offers Cristalización as a demo')
    check(demo.get_by_role('button', name='Probar Cristalización (versión demo)').is_disabled(), 'the demo button waits for a PGN')
    check(page.get_by_role('button', name='Cristalizar', exact=True).count() == 0, 'no «Cristalizar» button leads the screen')
    check(page.locator('.sheet-foot .btn.primary').inner_text().strip() == 'Analizar', 'the main action is «Analizar» (the traditional import)')
    check(y(page, '#imp-text') < y(page, '.crystal-demo'), 'the demo block sits below the text box')
    page.set_input_files('.import-sheet input[type=file]', SMALL)
    page.wait_for_selector('.imp-list', timeout=30000)
    check(page.locator('.imp-item').count() >= 1, 'the file is read as lines to add')
    check(y(page, '.imp-list') < y(page, '.crystal-demo'), 'the demo block comes after the list of lines')
    check(page.locator('.imp-body > :first-child').evaluate("e => !e.classList.contains('crystal-demo')"), 'nothing about Cristalización opens the list')
    foot = page.locator('.sheet-foot .btn.primary').inner_text().strip()
    check(foot.startswith('Añadir'), f'the main action adds the lines ({foot})')
    page.screenshot(path='/tmp/qa-import-small.png')

    # the demo is still one click away, and says so
    page.locator('.crystal-demo').get_by_role('button', name='Probar Cristalización').click()
    page.wait_for_selector('.crystal-game', timeout=30000)
    check('versión demo' in page.locator('.crystal-title .eyebrow').inner_text().lower(), 'the Cristalización sheet says it is a demo')
    page.keyboard.press('Escape'); page.wait_for_timeout(300)

    # 2. a working PGN with hundreds of variations: still the traditional import first
    page.reload(); page.wait_for_selector('.own-bar, .lm-toolbar, .shared-mine', timeout=15000)
    if page.locator('.own-actions').count() == 0:
        page.locator('.mine .world-card').first.click(); page.wait_for_selector('.own-bar', timeout=15000)
    page.locator('.own-actions').get_by_role('button', name='Añadir líneas').click()
    page.wait_for_selector('#imp-text', timeout=10000)
    if page.locator('.import-sheet .segmented button', has_text='PGN').count() and page.locator('#imp-text').count() == 0:
        page.locator('.import-sheet .segmented button', has_text='PGN').click()
    page.set_input_files('.import-sheet input[type=file]', big_pgn())
    page.wait_for_selector('.gate-body .notice', timeout=30000)
    check('variantes' in page.locator('.gate-body .notice').inner_text() and page.locator('.imp-list').count() == 0, 'a working PGN this big is warned about, not read yet')
    main = page.locator('.sheet-foot .btn.primary')
    check(main.inner_text().strip() == 'Importar tal cual', 'the main action is «Importar tal cual»')
    check(page.locator('.crystal-demo button').is_enabled(), 'the demo is still offered, quietly')
    check(y(page, '.crystal-demo') > y(page, '.gate-body .notice'), 'the demo comes after the warning')
    page.screenshot(path='/tmp/qa-import-big.png')
    main.click()
    page.wait_for_selector('.imp-list', timeout=180000)
    check(page.locator('.imp-item').count() > 70, f'imported as is: {page.locator(".imp-item").count()} lines to choose from')
    check(page.locator('.crystal-demo').count() == 1 and y(page, '.imp-list') < y(page, '.crystal-demo'), 'the demo block is after the list here too')

    # 3. another language
    page.evaluate("localStorage.setItem('traynsko:lang', 'de')"); page.reload(); page.wait_for_timeout(1500)
    if page.locator('.own-actions').count() == 0:
        page.locator('.mine .world-card').first.click(); page.wait_for_selector('.own-bar', timeout=15000)
    page.locator('.own-actions .btn.primary').click()
    page.wait_for_selector('.crystal-demo', timeout=10000)
    check('Demoversion' in page.locator('.crystal-demo').inner_text(), 'translated: the demo block in German')
    check(not any('cristaliz' in t.lower() for t in page.locator('.import-sheet').all_inner_texts()), 'no Spanish left in the PGN screen (German)')

    check(not errors, f'no page errors {errors[:2]}')
    b.close()

print('\n' + ('all ok' if not fails else f'{len(fails)} FAILED'))
sys.exit(1 if fails else 0)
