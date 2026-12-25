# «Preparación de torneo» in the browser: a repertoire of that kind, its PGN turned into one short line for each
# folder, the cut moved, another way added, several defences saved together as chapters; in Netero and in training the
# move of another defence is not a mistake; the game from the position; the Biblioteca without depuración; phones.
# Run `DEV_FAKE_LICHESS=1 DEV_AUTO_APPROVE=1 npm run dev` first.
import os, random, string, sys
from playwright.sync_api import sync_playwright
from qa_util import new_context, sign_in

SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/qa'
PGN = os.path.join(os.path.dirname(__file__), 'fixtures', 'tourney.pgn')
os.makedirs(SHOTS, exist_ok=True)
fails = []
def check(cond, what):
    print(('ok   ' if cond else 'FAIL ') + what)
    if not cond: fails.append(what)
TAG = ''.join(random.choices(string.ascii_uppercase, k=5))


def new_tournament(page, name):
    page.locator('.new-card').click()
    page.locator('#own-kind button', has_text='Preparación de torneo').click()
    page.fill('#own-name', name); page.locator('#own-color button', has_text='Negras').click()
    page.get_by_role('button', name='Crear repertorio').click()
    page.wait_for_selector('#imp-text', timeout=15000)
    page.set_input_files('.import-sheet input[type=file]', PGN)
    page.wait_for_selector('.tn-folder', timeout=30000); page.wait_for_timeout(300)


def square(page, sq, flipped=True):
    box = page.locator('.train-layer:not(.is-hidden) cg-board').bounding_box()
    f, r = ord(sq[0]) - 97, int(sq[1]) - 1
    if flipped: f = 7 - f
    else: r = 7 - r
    return box['x'] + (f + 0.5) * box['width'] / 8, box['y'] + (r + 0.5) * box['height'] / 8


def move(page, uci):
    for sq in (uci[:2], uci[2:4]):
        page.mouse.click(*square(page, sq)); page.wait_for_timeout(80)


OTHER = {'d7d5': 'c7c5', 'c7c5': 'd7d5'}

with sync_playwright() as p:
    exe = '/usr/bin/google-chrome'
    b = p.chromium.launch(**({'executable_path': exe} if os.path.exists(exe) else {}))
    errors = []
    page = new_context(b, 1280, 900).new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    sign_in(page, f'Tor{TAG}')
    new_tournament(page, 'Cerrado QA')
    check(page.locator('.tn-folder').count() == 5 and page.locator('.crystal-count').inner_text().startswith('5'), 'sheet: one line for each folder')
    names = page.locator('.tn-name').evaluate_all('e => e.map((x) => x.value)')
    check(names == ['Gambito Volga (Benko)', 'Defensa Grünfeld', 'Defensa Escandinava', 'Defensa Siciliana'], f'sheet: a chapter for each opening ({names})')
    row = page.locator('.tn-folder', has_text='Grünfeld')
    check('11...O-O' in row.locator('.tn-cut').first.inner_text(), 'sheet: the cut proposed')
    row.get_by_role('button', name='Cortar una jugada después').click()
    check('12...Bg4' in row.locator('.tn-cut').first.inner_text(), 'sheet: + moves the cut')
    row.locator('.chip', has_text='9.Rb1').click()
    check(row.locator('.tn-extra').count() == 1 and page.locator('.crystal-count').inner_text().startswith('6'), 'sheet: another way added')
    page.locator('.tn-folder', has_text='Rey').locator('input[type=checkbox]').click()
    check(page.locator('.tourney .sheet-foot .btn.primary').inner_text().lower() == 'guardar 5 líneas', 'sheet: a folder left out')
    page.screenshot(path=f'{SHOTS}/t01-sheet.png')
    page.get_by_role('button', name='Solo las líneas principales').click()
    check(page.locator('.crystal-count').inner_text().startswith('5') and '11...O-O' in row.locator('.tn-cut').first.inner_text(), 'sheet: back to the main lines')
    page.locator('.tourney .sheet-foot .btn.primary').click()
    page.wait_for_selector('.tourney', state='detached', timeout=15000); page.wait_for_timeout(800)
    check('5/70' in page.locator('.own-count').inner_text(), 'saved: four defences in one repertoire')
    check(page.locator('.dep-chip').count() == 0 and page.locator('#lm-sort').count() == 0 and page.get_by_text('Variantes no consideradas').count() == 0, 'library: nothing to depurate')
    page.screenshot(path=f'{SHOTS}/t02-library.png')

    # Netero: the other defence is not a fail
    page.locator('.tabs .tab', has_text='Netero').click(); page.wait_for_timeout(500)
    page.get_by_role('button', name='Netero completo').first.click() if page.get_by_role('button', name='Netero completo').count() else page.locator('.netero-layer .btn.primary').first.click()
    page.wait_for_timeout(500)
    if page.locator('.netero-layer .start-btn').count(): page.locator('.netero-layer .start-btn').click()
    st = lambda: page.evaluate('window.__neteroState()')
    seen = None
    for _ in range(60):
        s = st()
        if s and s['expected']:
            if s['expected'] in OTHER and s['ply'] == 1:
                move(page, OTHER[s['expected']]); page.wait_for_timeout(450)
                seen = (s, st(), page.locator('.netero-layer .banner').inner_text() if page.locator('.netero-layer .banner').count() else '')
                break
            move(page, s['expected'])
        page.wait_for_timeout(220)
    check(bool(seen) and seen[1]['fails'] == seen[0]['fails'] and seen[1]['fen'] == seen[0]['fen'], 'netero: the move of another defence is taken back, and is not a fail')
    check(bool(seen) and 'otra de tus líneas' in seen[2], f'netero: it says so ({seen and seen[2]!r})')
    page.screenshot(path=f'{SHOTS}/t03-netero.png')

    # training: the same, and the game from the position
    page.locator('.tabs .tab', has_text='Entrenar').click(); page.wait_for_timeout(500)
    page.locator('#tn-start button', has_text='Desde la posición').click(); page.wait_for_timeout(500)
    fen = page.evaluate('window.__traynskoFen()'); line = page.evaluate('window.__traynskoLine()')
    check(' w ' in fen and int(fen.split()[-1]) >= 11, f'training: the board waits at the position ({fen})')
    page.screenshot(path=f'{SHOTS}/t04-position.png')
    page.locator('.start-btn').first.click(); page.wait_for_timeout(600)
    check(page.locator('.status-card.phase-bot').count() == 1, 'training: the game starts at once')
    page.wait_for_function(f"() => window.__traynskoFen() !== '{fen}'", timeout=60000)
    check(True, 'training: the rival plays from there')

    # a phone
    phone = new_context(b, 390, 844).new_page()
    phone.on('pageerror', lambda e: errors.append(str(e)))
    sign_in(phone, f'Mov{TAG}')
    new_tournament(phone, 'Móvil QA')
    wide = phone.evaluate("() => { const s = document.querySelector('.crystal-body'); return [s.scrollWidth, s.clientWidth]; }")
    check(wide[0] <= wide[1] + 1, f'phone: nothing overflows ({wide})')
    phone.screenshot(path=f'{SHOTS}/t05-phone.png')
    check(not errors, f'no page errors {errors}')
    b.close()
print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: ' + '; '.join(fails)))
sys.exit(1 if fails else 0)
