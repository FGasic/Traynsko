"""Shared helpers for the browser checks (run against `npm run dev`)."""
import json, random, re, string, urllib.parse, urllib.request

BASE = 'http://localhost:8790'


def rand_ip():
    return f'10.{random.randint(1, 250)}.{random.randint(0, 255)}.{random.randint(1, 254)}'


def api(method, path, body=None, token=None, user=None):
    """user: an account token (from account()), sent as Traynsko's user header."""
    req = urllib.request.Request(BASE + '/api/' + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json', 'x-test-ip': rand_ip(), **({'Authorization': 'Bearer ' + token} if token else {}),
                                          **({'X-Traynsko-User': user} if user else {})})
    return json.loads(urllib.request.urlopen(req).read())


def account(name='QA'):
    """An approved (fake) Lichess account, by the API: its token, for api(..., user=)."""
    user = re.sub(r'[^A-Za-z0-9_-]', '', name) or 'QA'
    tok = api('POST', 'auth/lichess', {'code': user, 'verifier': 'v' * 64, 'redirectUri': BASE + '/'})['token']
    t = api('POST', 'admin/login', {'password': 'maestro-dev'})['token']
    api('PATCH', 'admin/accounts/' + user.lower(), {'status': 'approved'}, t)
    return tok


def new_key(prefix='qa'):
    """A key no other repertoire on the dev server uses (the key alone picks the repertoire)."""
    return prefix + '-' + ''.join(random.choice(string.ascii_lowercase + string.digits) for _ in range(8))


def make_world(name, key, chapters, hue=210, emblem='pawn', subtitle='', listed=True, account_only=False):
    """chapters: [(chapter name, 'w'|'b', [(line id, uci string), ...]), ...]"""
    t = api('POST', 'admin/login', {'password': 'maestro-dev'})['token']
    w = api('POST', 'admin/worlds', {'name': name, 'subtitle': subtitle, 'password': key, 'emblem': emblem, 'hue': hue, 'listed': listed, 'accountOnly': account_only}, t)['world']
    for cname, color, lines in chapters:
        api('POST', f"admin/worlds/{w['id']}/reps", {'name': cname, 'color': color, 'lines': [
            {'id': lid, 'event': cname, 'white': 'QA', 'black': lid, 'uci': uci} for lid, uci in lines]}, t)
    return w


def new_context(browser, width, height, touch=None, **kw):
    touch = (width < 1000) if touch is None else touch
    kw.setdefault('locale', 'es-ES')   # the app follows the browser's language; these checks read the Spanish texts
    ctx = browser.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2 if touch else 1,
                              is_mobile=touch and width < 1000, has_touch=touch, **kw)
    ctx.set_extra_http_headers({'x-test-ip': rand_ip()})   # the dev server rate-limits per IP
    return ctx


def sign_in(page, name='QA'):
    """Fake Lichess sign-in (dev server with DEV_FAKE_LICHESS=1). A new account is approved by the master here.
    Traynsko is used only with an approved account: there are no guests."""
    user = re.sub(r'[^A-Za-z0-9_-]', '', name) or 'QA'
    page.goto(BASE); page.wait_for_timeout(300)
    page.evaluate("() => localStorage.setItem('traynsko:oauth', JSON.stringify({ state: 'qa', verifier: 'v'.repeat(64), redirectUri: location.origin + '/', at: Date.now() }))")
    page.goto(BASE + '/?code=' + urllib.parse.quote(user) + '&state=qa')
    page.wait_for_selector('.account-bar.signed', timeout=15000)
    page.wait_for_timeout(500)
    if page.locator('.access-panel').count():
        t = api('POST', 'admin/login', {'password': 'maestro-dev'})['token']
        api('PATCH', 'admin/accounts/' + user.lower(), {'status': 'approved'}, t)
        page.reload(); page.wait_for_selector('.shared-mine', timeout=15000)
    return user


def enter_with_key(page, key, name='QA', goto=True):
    """Signed in with a (fake) Lichess account, an old key -> the repertoire opens on its board, waiting to start.
    Keys work only while the transition lasts (the dev server starts it at its first request)."""
    if goto:
        page.goto(BASE); page.wait_for_timeout(700)
    if not page.locator('.account-bar.signed').count():
        sign_in(page, name)
    if page.locator('.topbar').count() and not page.locator('.portal').count():
        page.locator('.topbar .brand').click(); page.wait_for_timeout(400)
    if page.get_by_role('button', name='Usar una clave').count():
        page.get_by_role('button', name='Usar una clave').click()
    page.fill('#key-pass', key)
    page.locator('.key-form').get_by_role('button', name='Entrar', exact=True).click()
    page.wait_for_selector('.train cg-board', timeout=15000)
    page.wait_for_timeout(1200)


def my_games(page):
    """«Mis partidas»: the last section of the Atlas, by the parchment at its top."""
    page.locator('.tab', has_text='Atlas').click()
    page.locator('.scroll-btn').click()
    page.wait_for_selector('.my-games .game-list, .my-games .empty', timeout=15000)


def begin(page):
    """«Comenzar partida»."""
    page.locator('.train .start-btn').click()
    page.wait_for_timeout(700)


def square_xy(page, s):
    """Centre of square s on the training board, whichever way it is oriented."""
    box = page.locator('.train cg-board').bounding_box(); u = box['width'] / 8
    white = page.evaluate("() => document.querySelector('.train .cg-wrap').classList.contains('orientation-white')")
    f, r = ord(s[0]) - 97, int(s[1]) - 1
    col, row = (f, 7 - r) if white else (7 - f, r)
    return box['x'] + (col + .5) * u, box['y'] + (row + .5) * u


def play(page, uci, wait=700, touch=False):
    a, b = square_xy(page, uci[:2]), square_xy(page, uci[2:4])
    if touch:
        page.touchscreen.tap(*a); page.wait_for_timeout(60); page.touchscreen.tap(*b)
    else:
        page.mouse.click(*a); page.wait_for_timeout(60); page.mouse.click(*b)
    page.wait_for_timeout(wait)
