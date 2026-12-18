"""Sharing QA (phase 2): Traynsko only with Lichess; a repertoire shared by username like a Lichess study; «Compartidos
conmigo» with «Nuevo»; copy and export when allowed; taking someone out and leaving; old keys only during the transition;
the master's room (banner, sharing, a repertoire without a key). Phone and desktop.
Run against the dev server started with DEV_FAKE_LICHESS=1 (npm run dev) and WITHOUT DEV_AUTO_APPROVE: the master's
approval and «Invitado por» are part of what is checked. Exit code 1 on failure.
A repertoire shared by its owner makes its members collaborators (they edit it and may always copy it); the master can
make one a viewer (trains it only; copies only when the owner allows them)."""
import sys, re
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright
from qa_util import BASE, api, new_context, new_key, sign_in

SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp'
PGN = """[White "Benko"]
[Black "Aceptada"]

1. d4 Nf6 2. c4 c5 3. d5 b5 4. cxb5 (4. Nf3 b4) 4... a6 5. bxa6 (5. e3 e6) 5... Bxa6 6. Nc3 d6 *
"""
ok = True


def expect(cond, label):
    global ok
    print(('OK   ' if cond else 'FAIL ') + label, flush=True)
    ok &= bool(cond)


def iso(days):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat().replace('+00:00', 'Z')


def text(page, sel):
    return page.locator(sel).first.inner_text() if page.locator(sel).count() else ''


def main():
    tag = new_key('x')[-4:].upper()
    PROFE, ALU, NEW = f'Profe{tag}', f'Alumno{tag}', f'Esperanza{tag}'
    admin = api('POST', 'admin/login', {'password': 'maestro-dev'})['token']
    api('PATCH', 'admin/config', {'keysUntil': iso(14)}, admin)
    with sync_playwright() as p:
        b = p.chromium.launch()
        errs = []

        def page_of(w, h):
            pg = new_context(b, w, h, accept_downloads=True).new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            return pg

        # ---------- nobody without Lichess ----------
        g = page_of(1280, 860)
        g.goto(BASE); g.wait_for_timeout(800)
        expect('entra con lichess' in text(g, '.portal-hero h1').lower(), 'guest: «Entra con Lichess»')
        expect(g.locator('#key-pass').count() == 0 and g.locator('.world-card').count() == 0, 'guest: no key, no list')
        g.screenshot(path=f'{SHOTS}/s01-guest.png')

        # ---------- the owner shares a repertoire of his own ----------
        pr = page_of(1280, 860)
        sign_in(pr, PROFE)
        expect('cuando tu entrenador' in text(pr, '.shared-mine').lower(), 'owner: «Compartidos conmigo» empty, explained')
        pr.locator('.new-card').click()
        pr.fill('#own-name', 'Benko compartida'); pr.locator('#own-color button', has_text='Negras').click()
        pr.get_by_role('button', name='Crear repertorio').click()
        pr.wait_for_selector('#imp-text'); pr.fill('#imp-text', PGN)
        pr.get_by_role('button', name='Analizar').click(); pr.locator('.import-sheet .sheet-foot .btn.primary').click()
        pr.wait_for_selector('.lm-line')
        pr.locator('.own-actions').get_by_role('button', name='Compartir').click(); pr.wait_for_selector('.share-sheet')
        pr.fill('#share-users', f'{ALU}, NadieX{tag} Futuro{tag}')
        pr.locator('.share-sheet').get_by_role('button', name='Invitar').click(); pr.wait_for_selector('.share-said')
        said = text(pr, '.share-said').lower()
        expect('lo verán al entrar' in said and 'no existe en lichess' in said, f'owner: what the invitation did ({said})')
        expect(pr.input_value('#share-users').lower() == f'nadiex{tag}'.lower(), 'owner: the unknown name stays, to fix it')
        expect(pr.locator('.member.waiting').count() == 2, 'owner: two invitations wait for a first sign-in')
        pr.screenshot(path=f'{SHOTS}/s02-share-sheet.png')

        # ---------- the student: approved by the master, it is there, marked new ----------
        al = page_of(390, 800)
        sign_in(al, ALU)   # (sign_in approves new accounts as the master would)
        acc = api('GET', 'admin/accounts', token=admin)['accounts']
        expect(next(a for a in acc if a['id'] == ALU.lower()).get('invitedBy') == PROFE, 'master: «Invitado por» in the account')
        card = al.locator('.shared-mine .world-card', has_text='Benko compartida')
        expect(card.count() == 1 and 'nuevo' in card.inner_text().lower() and PROFE.lower() in card.inner_text().lower(), 'student: shared, new, from the owner')
        al.screenshot(path=f'{SHOTS}/s03-student-cover.png', full_page=True)
        card.click(); al.wait_for_selector('.topbar')
        al.locator('.tab', has_text='Biblioteca').click(); al.wait_for_selector('.member-bar')
        expect(al.locator('.member-bar').get_by_role('button', name='Copiar a mis repertorios').count() == 1, 'student: may copy')
        expect(al.locator('.own-actions').get_by_role('button', name='Añadir líneas').count() == 1 and 'colaborador' in text(al, '.member-bar').lower(), 'student: a collaborator by default (edits it)')
        al.screenshot(path=f'{SHOTS}/s04-student-library.png', full_page=True)
        with al.expect_download() as dl:
            al.locator('.member-bar').get_by_role('button', name='Exportar PGN').click()
        expect(dl.value.suggested_filename.endswith('.pgn'), 'student: export PGN')
        al.locator('.member-bar').get_by_role('button', name='Copiar a mis repertorios').click(); al.wait_for_selector('.copy-sheet')
        expect(re.search(r'\b3/\d+', text(al, '.copy-sheet .share-head')), 'copy: all lines picked when they fit')
        if al.get_attribute('.copy-chap-name', 'aria-expanded') != 'true':
            al.locator('.copy-chap-name').click()
        al.locator('.copy-line .check').first.click()
        expect(re.search(r'\b2/\d+', text(al, '.copy-sheet .share-head')), 'copy: one line left out')
        al.fill('#copy-name', 'Mi Benko'); al.screenshot(path=f'{SHOTS}/s05-copy.png')
        al.locator('.copy-sheet .sheet-foot .btn.primary').click()
        al.wait_for_selector('.own-actions >> text=Añadir líneas', timeout=10000)
        expect('mi benko' in text(al, '.world-badge').lower(), 'copy: opens as a repertoire of the student\'s own')

        # ---------- copies off; the student taken out ----------
        pr.locator('#share-copyable').click(); pr.wait_for_timeout(600)
        al.locator('.topbar .brand').click(); al.wait_for_selector('.shared-mine .world-card')
        expect('nuevo' not in text(al, '.shared-mine').lower(), 'student: no longer new once opened')
        al.locator('.shared-mine .world-card', has_text='Benko compartida').click(); al.wait_for_selector('.topbar')
        al.locator('.tab', has_text='Biblioteca').click(); al.wait_for_selector('.member-bar')
        expect(al.locator('.member-bar').get_by_role('button', name='Copiar a mis repertorios').count() == 1, 'student (collaborator): may still copy when copies are off')
        # the master makes the student a viewer: no copying (copies are off) and no editing
        wid = next(w['id'] for w in api('GET', 'admin/overview', token=admin)['worlds'] if w['name'] == 'Benko compartida' and w['owner'] == PROFE.lower())
        api('POST', f'admin/worlds/{wid}/access', {'member': 'lichess:' + ALU.lower(), 'access': 'viewer'}, admin)
        al.reload(); al.wait_for_selector('.topbar'); al.locator('.tab', has_text='Biblioteca').click(); al.wait_for_selector('.member-bar')
        expect(al.locator('.member-bar').get_by_role('button', name='Copiar a mis repertorios').count() == 0 and al.locator('.own-actions').get_by_role('button', name='Añadir líneas').count() == 0, 'student (viewer): no copying when the owner turns it off, no editing')
        pr.locator('.share-sheet').get_by_role('button', name='Cerrar').click()   # reopened: the student is in now
        pr.locator('.own-actions').get_by_role('button', name='Compartir').click(); pr.wait_for_selector('.member:not(.waiting)')
        pr.locator('.member:not(.waiting)').get_by_role('button', name='Quitar').click()
        pr.locator('.member .confirm .btn.danger').click(); pr.wait_for_timeout(600)
        expect(pr.locator('.member:not(.waiting)').count() == 0, 'owner: taken out')
        pr.locator('.share-sheet').get_by_role('button', name='Cerrar').click()
        al.locator('.tab', has_text='Partidas').click()   # the next request finds out
        al.wait_for_selector('.portal', timeout=10000); al.wait_for_timeout(400)
        expect('ya no tienes acceso' in text(al, '.portal').lower(), 'student: told, back on the cover')
        expect('benko compartida' not in text(al, '.shared-mine').lower(), 'student: gone from the list')

        # ---------- old keys: only during the transition ----------
        key = new_key('cata')
        api('POST', 'admin/worlds', {'name': f'Catalana {tag}', 'password': key, 'emblem': 'rook', 'hue': 200}, admin)
        al.get_by_role('button', name='Usar una clave').click(); al.fill('#key-pass', key)
        al.locator('.key-form').get_by_role('button', name='Entrar', exact=True).click(); al.wait_for_selector('.topbar')
        al.locator('.topbar .brand').click(); al.wait_for_selector('.shared-mine .world-card')
        expect(f'catalana {tag}'.lower() in text(al, '.shared-mine').lower(), 'keys: the repertoire stays in «Compartidos conmigo»')
        api('PATCH', 'admin/config', {'keysUntil': iso(-0.001)}, admin)
        al.reload(); al.wait_for_selector('.topbar'); al.locator('.topbar .brand').click(); al.wait_for_selector('.shared-mine')
        expect(al.get_by_role('button', name='Usar una clave').count() == 0, 'keys: no key form once retired')
        al.locator('.shared-mine .world-card', has_text=f'Catalana {tag}').click(); al.wait_for_selector('.topbar')
        expect(f'catalana {tag}'.lower() in text(al, '.world-badge').lower(), 'keys: who entered with one still enters, without it')
        api('PATCH', 'admin/config', {'keysUntil': iso(14)}, admin)

        # ---------- the master's room ----------
        m = page_of(1280, 900)
        m.goto(BASE); m.locator('.master-star').click(); m.fill('#master-pass', 'maestro-dev')
        m.get_by_role('button', name='Entrar a la Sala').click(); m.wait_for_selector('.keys-banner')
        expect('funcionan hasta' in text(m, '.keys-banner'), 'room: until when the keys work')
        m.locator('.aw-main', has_text=f'Catalana {tag}').click(); m.wait_for_selector('.editor')
        m.locator('.panel-head').get_by_role('button', name='Compartir').click(); m.wait_for_selector('.share-sheet')
        expect(ALU.lower() in text(m, '.share-sheet').lower(), 'room: who has it')
        m.fill('#share-users', NEW); m.locator('.share-sheet').get_by_role('button', name='Invitar').click(); m.wait_for_selector('.share-said')
        m.screenshot(path=f'{SHOTS}/s06-room-share.png')
        m.locator('.share-sheet').get_by_role('button', name='Cerrar').click()
        m.get_by_role('button', name='Todos los repertorios').click()
        m.get_by_role('button', name='+ Nuevo repertorio').click()
        expect(m.locator('#c-pass').count() == 0, 'room: a new repertoire has no key')
        m.get_by_role('button', name='Cancelar').click()
        m.locator('.keys-banner').get_by_role('button', name='Terminar ya').click()
        m.locator('.keys-banner').get_by_role('button', name='Terminar ahora').click(); m.wait_for_timeout(600)
        expect('ya no funcionan' in text(m, '.keys-banner'), 'room: keys ended from the banner')
        m.screenshot(path=f'{SHOTS}/s07-room-keys-ended.png')
        m.locator('.keys-banner').get_by_role('button', name='Reactivarlas 7 días').click(); m.wait_for_timeout(600)
        expect('funcionan hasta' in text(m, '.keys-banner'), 'room: keys back for 7 days')

        # ---------- invited by the master: approved, and in, at the first sign-in ----------
        e = page_of(390, 800)
        e.goto(BASE); e.wait_for_timeout(300)
        e.evaluate("() => localStorage.setItem('traynsko:oauth', JSON.stringify({ state: 'qa', verifier: 'v'.repeat(64), redirectUri: location.origin + '/', at: Date.now() }))")
        e.goto(BASE + '/?code=' + NEW + '&state=qa'); e.wait_for_selector('.shared-mine .world-card', timeout=15000)
        expect(f'catalana {tag}'.lower() in text(e, '.shared-mine').lower() and e.locator('.access-panel').count() == 0, 'master invite: approved and in at the first sign-in')
        e.screenshot(path=f'{SHOTS}/s08-phone-invited.png', full_page=True)

        api('PATCH', 'admin/config', {'keysUntil': iso(14)}, admin)
        if errs: print('page errors', errs[:3]); expect(False, 'no page errors')
        b.close()
    print('RESULT', 'PASS' if ok else 'FAIL')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
