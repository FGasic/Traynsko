// Own repertoires: approval of accounts, «Mis repertorios», editing with checks, the master's controls.
import { Chess } from 'chess.js';
import { createApp, describeChanges } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';
import { parseLines, parseRepertoire } from '../src/lib/pgn';
import { planImport, problems, walk, OWN, type Entry } from '../shared/repertoire';
import type { Line } from '../shared/types';

const kv = memoryKV();
const fakeLichess = {
  identify: async (code: string) => ({ id: code.toLowerCase(), username: code }),
  // anyone exists on Lichess except names starting with «nadie»
  user: async (name: string) => (name.toLowerCase().startsWith('nadie') ? null : { id: name.toLowerCase(), username: name }),
};
const app = createApp(async () => kv, hashSecret('Maestra-123', 1 << 12), { lichess: fakeLichess });
let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const call = (method: string, path: string, body: any = {}, auth?: string, user?: string, ip = '1.1.1.1') => {
  const u = new URL('http://x' + path);
  return app({ method, path: u.pathname, query: u.searchParams, auth: auth ? 'Bearer ' + auth : undefined, user, body, ip });
};
const login = async (code: string) => ((await call('POST', '/api/auth/lichess', { code, verifier: 'v'.repeat(64), redirectUri: 'https://traynsko.vercel.app/' })).body as any);
const uciOf = (sans: string) => { const c = new Chess(); return sans.split(' ').filter(Boolean).map((s) => { const m = c.move(s); return m.from + m.to + (m.promotion ?? ''); }).join(' '); };
const L = (id: string, name: string, sans: string): Line => ({ id, event: '', white: name, black: '', uci: uciOf(sans) });

const BENKO = `[Event "Benko"]
[White "Benko"]
[Black "Aceptada"]

1. d4 Nf6 2. c4 c5 3. d5 b5 4. cxb5 (4. Nf3 b4 {quiet}) 4... a6 5. bxa6 (5. e3 $1 e6) 5... Bxa6 6. Nc3 d6 *
`;

(async () => {
  /* ---------- PGN with variations ---------- */
  const rep = parseLines(BENKO);
  check(rep.lines.length === 3 && rep.fromVariations === 2 && rep.errors.length === 0, 'pgn: each variation is a line');
  check(rep.lines[0].white === 'Benko' && rep.lines[0].black === 'Aceptada' && rep.lines[0].uci.split(' ').length === 12, 'pgn: main line first, with its name');
  check(rep.lines.some((l) => l.black === 'Aceptada · 4.Nf3' && l.uci.endsWith('g1f3 b5b4')), 'pgn: variation named by where it leaves the main line');
  check(rep.lines.some((l) => l.black === 'Aceptada · 5.e3'), 'pgn: second variation');
  check(parseRepertoire(BENKO).lines.length === 1, 'pgn: the master upload still keeps only the main line');
  const nested = parseLines('[White "X"]\n\n1. e4 e5 (1... c5 2. Nf3 (2. Nc3 Nc6) 2... d6) 2. Nf3 Nc6 *');
  check(nested.lines.length === 3 && nested.lines.some((l) => l.black === '1...c5 · 2.Nc3'), 'pgn: nested variations');
  const broken = parseLines('[White "Y"]\n\n1. e4 e5 (1... Qh4 2. Ke3) 2. Nf3 *');
  check(broken.lines.length === 1 && broken.errors.length === 1, 'pgn: an illegal variation is reported, the rest kept');

  /* ---------- checks shared with the server ---------- */
  const a = L('a', 'Nimzo', 'd4 Nf6 c4 e6 Nc3 Bb4'), b = L('b', 'Por c4', 'c4 e6 d4 Nf6 Nc3 d5');
  const pr = problems([{ id: 'a', line: a, color: 'b' }, { id: 'b', line: b, color: 'b' }]);
  check(pr.length === 1 && pr[0].kind === 'contradiction' && pr[0].message.includes('3...d5') && pr[0].message.includes('3...Bb4'), 'checks: contradiction across a transposition');
  check(problems([{ id: 'a', line: a, color: 'w' }, { id: 'b', line: L('b2', 'Con d5', 'd4 Nf6 c4 e6 Nc3 d5'), color: 'w' }]).length === 0, 'checks: the opponent may branch');
  const short = L('s', 'Corta', 'd4 Nf6 c4');
  check(problems([{ id: 'a', line: a, color: 'b' }, { id: 's', line: short, color: 'b' }]).some((p) => p.kind === 'contained' && p.ids[0] === 's'), 'checks: a line inside another');
  check(problems([{ id: 'x', line: L('x', 'Sin mías', 'e4'), color: 'b' }])[0]?.kind === 'no_own', 'checks: a line with none of your moves');
  check(walk({ uci: 'e2e4 e2e4' }) === null, 'checks: illegal moves');

  /* ---------- import preview ---------- */
  const saved: Entry[] = [{ id: 'r:a', line: a, color: 'b' }];
  const incoming = [
    L('i0', 'Igual', 'd4 Nf6 c4 e6 Nc3 Bb4'),            // already there
    L('i1', 'Más larga', 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O'),  // extends the saved line
    L('i2', 'Otra', 'd4 Nf6 Nf3 e6'),                     // new
    L('i3', 'Choque', 'c4 e6 d4 Nf6 Nc3 d5'),            // contradicts the saved line
    L('i4', 'Blanca', 'e4'),                              // none of your moves
  ];
  let plan = planImport(saved, incoming, 'b', 50);
  check(plan.items.map((x) => x.state).join() === 'exists,extends,new,conflict,no_own', 'plan: states');
  check(plan.items[1].replaces[0] === 'r:a' && plan.total === 2 && plan.adding === 2, 'plan: an extension replaces the saved line');
  check(plan.items[3].note!.includes('3...d5') && !plan.items[3].on, 'plan: a contradiction stays out and says why');
  plan = planImport(saved, incoming, 'b', 50, { prefer: [3] });
  check(plan.items[3].on && plan.drop[0] === 'r:a' && plan.items[1].state === 'conflict', 'plan: picking a contradicting line drops what it contradicts');
  plan = planImport(saved, incoming, 'b', 1);
  check(plan.items[1].on && !plan.items[2].on && plan.total === 1, 'plan: no room, extensions still fit');
  plan = planImport(saved, incoming, 'b', 1, { on: new Set([2]) });
  check(plan.items[2].on && plan.total === 2, 'plan: switched on by hand, even over the limit (saving then says so)');
  plan = planImport(saved, incoming, 'b', 50, { off: new Set([2]) });
  check(!plan.items[2].on && plan.adding === 1, 'plan: switched off');

  /* ---------- approval of accounts ---------- */
  const admin = ((await call('POST', '/api/admin/login', { password: 'Maestra-123' })).body as any).token;
  const ana = await login('Ana');
  check(ana.status === 'new', 'approval: a new account starts without access');
  let r = await call('GET', '/api/me', {}, undefined, ana.token);
  check(r.status === 200 && (r.body as any).status === 'new', 'approval: it can see where it stands');
  r = await call('GET', '/api/mine', {}, undefined, ana.token);
  check(r.status === 403 && (r.body as any).error === 'account_new', 'approval: nothing else before approval');
  r = await call('POST', '/api/me/request', { message: 'Ana Ruiz, club Prat' }, undefined, ana.token);
  check(r.status === 200 && (r.body as any).status === 'pending', 'approval: request sent');
  r = await call('GET', '/api/admin/accounts', {}, admin);
  const pend = (r.body as any).accounts.find((x: any) => x.id === 'ana');
  check(pend?.status === 'pending' && pend.request.message === 'Ana Ruiz, club Prat' && (await kv.smembers('tr:req')).includes('ana'), 'approval: the master sees the request');
  r = await call('GET', '/api/admin/accounts', {}, undefined, ana.token); check(r.status === 401, 'approval: accounts are the master\'s');
  // a pending account can't enter with a key either
  const wk = ((await call('POST', '/api/admin/worlds', { name: 'Benko', password: 'benko-2026' }, admin)).body as any).world.id;
  await call('POST', `/api/admin/worlds/${wk}/reps`, { name: 'Benko', color: 'b', lines: parseRepertoire(BENKO).lines }, admin);
  r = await call('POST', '/api/enter', { password: 'benko-2026' }, undefined, ana.token);
  check(r.status === 403 && (r.body as any).error === 'account_pending', 'approval: no key entry while pending');
  r = await call('PATCH', '/api/admin/accounts/ana', { status: 'approved' }, admin);
  check(r.status === 200 && !(await kv.smembers('tr:req')).includes('ana'), 'approval: approved');
  r = await call('GET', '/api/mine', {}, undefined, ana.token);
  check(r.status === 200 && (r.body as any).worlds.length === 0 && (r.body as any).limit === OWN.repertoires, 'approval: in, with 7 repertoires');
  // rejected and suspended
  const bea = await login('Bea');
  await call('POST', '/api/me/request', {}, undefined, bea.token);
  await call('PATCH', '/api/admin/accounts/bea', { status: 'rejected' }, admin);
  r = await call('POST', '/api/me/request', { message: 'otra vez' }, undefined, bea.token);
  check(r.status === 403 && (r.body as any).error === 'account_rejected', 'approval: a rejected account cannot ask again');
  r = await call('PATCH', '/api/admin/accounts/bea', { status: 'maybe' }, admin); check(r.status === 400, 'approval: unknown status refused');
  // an account from before approvals (no status) is approved
  const old = await login('Antiguo');
  const doc = (await kv.get<any>('tr:u:antiguo'))!; delete doc.status; await kv.set('tr:u:antiguo', doc);
  r = await call('GET', '/api/mine', {}, undefined, old.token); check(r.status === 200, 'approval: accounts from before are approved');

  /* ---------- own repertoires ---------- */
  r = await call('POST', '/api/mine', { name: 'Mi Benko', color: 'b' }, undefined, ana.token);
  check(r.status === 200 && (r.body as any).world.color === 'b' && (r.body as any).world.lineCount === 0, 'own: created');
  const mine = (r.body as any).world.id;
  r = await call('POST', '/api/mine', { name: 'Sin color' }, undefined, ana.token); check(r.status === 400, 'own: colour required');
  r = await call('GET', '/api/worlds'); check(!(r.body as any).worlds.some((w: any) => w.id === mine), 'own: not in the public list');
  r = await call('POST', '/api/enter', { world: mine }, undefined, ana.token);
  check(r.status === 200, 'own: the owner enters without a key');
  const wt = (r.body as any).token;
  r = await call('GET', '/api/content', {}, wt, ana.token);
  check(r.status === 200 && (r.body as any).own?.ver === 0 && (r.body as any).own.limit === OWN.lines && (r.body as any).own.color === 'b', 'own: the owner gets what editing needs');
  r = await call('POST', '/api/enter', { world: mine }, undefined, old.token); check(r.status === 403 && (r.body as any).error === 'not_member', 'own: nobody else enters');
  r = await call('GET', '/api/content', {}, wt, old.token); check(r.status === 403, 'own: the owner\'s token is no use to another account');
  r = await call('GET', '/api/content', {}, wt); check(r.status === 401 && (r.body as any).error === 'account_required', 'own: nor without an account');
  r = await call('POST', '/api/enter', { password: '' }, undefined, ana.token); check(r.status === 400, 'own: no key opens it');

  // first import: a new chapter
  const lines = parseLines(BENKO).lines;
  r = await call('PUT', `/api/mine/${mine}/reps/new`, { ver: 0, lines }, undefined, ana.token);
  check(r.status === 200 && (r.body as any).ver === 1 && (r.body as any).rep.lineCount === 3 && (r.body as any).rep.color === 'b', 'edit: first chapter');
  const chap = (r.body as any).rep.id;
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 0, lines }, undefined, ana.token);
  check(r.status === 409 && (r.body as any).error === 'stale', 'edit: an old version is refused');
  const clash = { id: 'clash1', event: '', white: 'Choque', black: '', uci: uciOf('d4 Nf6 c4 e6') };
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 1, lines: [...lines, clash] }, undefined, ana.token);
  check(r.status === 400 && (r.body as any).error === 'invalid_lines' && (r.body as any).message.includes('2...e6'), 'edit: a contradiction is refused, with the moves');
  // «Preparación de torneo»: several defences to the same moves live together
  {
    let q = await call('POST', '/api/mine', { name: 'Cerrado', color: 'b', tournament: true }, undefined, ana.token);
    const t = (q.body as any).world; check(q.status === 200 && t.tournament === true, 'tournament: created as such');
    const two = (ver: number) => ({ ver, reps: [{ id: 'new1', name: 'Volga', color: 'b', lines }, { id: 'new2', name: 'Nimzoindia', color: 'b', lines: [clash] }] });
    q = await call('PUT', `/api/mine/${t.id}`, two(0), undefined, ana.token);
    check(q.status === 200 && (q.body as any).reps.length === 2, 'tournament: two defences to the same moves, one repertoire');
    const n = ((await call('POST', '/api/mine', { name: 'Normal', color: 'b' }, undefined, ana.token)).body as any).world;
    q = await call('PUT', `/api/mine/${n.id}`, two(0), undefined, ana.token);
    check(!n.tournament && q.status === 400 && (q.body as any).error === 'invalid_lines', 'tournament: a normal one still refuses them');
    await call('DELETE', `/api/mine/${n.id}`, {}, undefined, ana.token);
    // the PGN's comments travel with the line, within bounds
    const noted = { ...clash, notes: { '4': ' La idea ', '99': 'fuera', x: 'no', '2': 7, '1': 'a'.repeat(5000) } };
    q = await call('PUT', `/api/mine/${t.id}`, { ver: 1, reps: [{ id: 'new1', name: 'Nimzoindia', color: 'b', lines: [noted] }] }, undefined, ana.token);
    check(q.status === 200, 'notes: saved');
    const nt = ((await call('POST', '/api/enter', { world: t.id }, undefined, ana.token)).body as any).token;
    const kept = ((await call('GET', '/api/content', {}, nt, ana.token)).body as any).reps[0].lines[0].notes;
    check(kept?.['4'] === 'La idea' && kept['1'].length === 800 && Object.keys(kept).length === 2, `notes: only those of its moves, and not too long (${Object.keys(kept ?? {}).join()})`);
    q = await call('DELETE', `/api/mine/${t.id}`, {}, undefined, ana.token); check(q.status === 200, 'tournament: deleted');
  }
  const inside = { id: 'in1', event: '', white: 'Dentro', black: '', uci: uciOf('d4 Nf6 c4 c5') };
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 1, lines: [...lines, inside] }, undefined, ana.token);
  check(r.status === 400 && (r.body as any).message.includes('contenida'), 'edit: a line inside another is refused');
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 1, lines: [...lines, { ...inside, id: 'w1', uci: uciOf('e4') }] }, undefined, ana.token);
  check(r.status === 400 && (r.body as any).message.includes('ninguna jugada'), 'edit: a line without your moves is refused');
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 1, lines: [...lines, { ...lines[0] }] }, undefined, ana.token);
  check(r.status === 400, 'edit: repeated ids refused');
  // rename, trim, delete
  const renamed = lines.map((l, i) => (i === 0 ? { ...l, white: 'Benko principal' } : l));
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 1, lines: renamed }, undefined, ana.token);
  check(r.status === 200 && (r.body as any).ver === 2, 'edit: rename');
  const trimmed = renamed.map((l, i) => (i === 0 ? { ...l, uci: l.uci.split(' ').slice(0, 10).join(' ') } : l));
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 2, lines: trimmed }, undefined, ana.token);
  check(r.status === 200, 'edit: trim');
  const tooShort = renamed.map((l, i) => (i === 0 ? { ...l, uci: l.uci.split(' ').slice(0, 4).join(' ') } : l));
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 3, lines: tooShort }, undefined, ana.token);
  check(r.status === 400 && (r.body as any).message.includes('contenida'), 'edit: trimming into another line is refused');
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 3, lines: trimmed.slice(1) }, undefined, ana.token);
  check(r.status === 200 && (r.body as any).rep.lineCount === 2, 'edit: delete');
  r = await call('GET', '/api/content', {}, wt, ana.token);
  check((r.body as any).reps[0].lines.length === 2 && (r.body as any).own.ver === 4, 'edit: content follows');
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 4, lines: trimmed.slice(1) }, undefined, old.token);
  check(r.status === 404, 'edit: only the owner');
  // at most OWN.lines (70) lines
  const many: Line[] = [];
  const firsts = new Chess().moves();
  for (const w1 of firsts) {
    const c = new Chess(); c.move(w1); c.move('Nc6');
    for (const w2 of c.moves().slice(0, 4)) many.push(L('m' + many.length, `L${many.length}`, `${w1} Nc6 ${w2}`));
  }
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 4, lines: many.slice(0, OWN.lines) }, undefined, ana.token);
  check(OWN.lines === 70 && r.status === 200, 'limit: 70 lines fit');
  r = await call('PUT', `/api/mine/${mine}/reps/${chap}`, { ver: 5, lines: many.slice(0, OWN.lines + 1) }, undefined, ana.token);
  check(r.status === 400 && (r.body as any).error === 'too_many_lines', 'limit: 71 lines do not');
  r = await call('PATCH', `/api/mine/${mine}`, { name: 'Benko de Ana' }, undefined, ana.token);
  check(r.status === 200 && (r.body as any).world.name === 'Benko de Ana', 'own: renamed');

  // how many repertoires
  for (let i = 2; i <= OWN.repertoires; i++) await call('POST', '/api/mine', { name: `R${i}`, color: 'w' }, undefined, ana.token);
  r = await call('POST', '/api/mine', { name: 'Uno más', color: 'w' }, undefined, ana.token);
  check(r.status === 400 && (r.body as any).error === 'too_many_repertoires', 'limit: 7 repertoires');
  r = await call('PATCH', '/api/admin/accounts/ana', { repLimit: 8 }, admin);
  check(r.status === 200 && (r.body as any).limit === 8, 'limit: the master raises it for one account');
  r = await call('POST', '/api/mine', { name: 'Uno más', color: 'w' }, undefined, ana.token); check(r.status === 200, 'limit: then it fits');
  r = await call('PATCH', '/api/admin/accounts/ana', { repLimit: 99 }, admin); check(r.status === 400, 'limit: within reason');
  r = await call('GET', '/api/admin/accounts', {}, admin);
  const acc = (r.body as any).accounts.find((x: any) => x.id === 'ana');
  check(acc.owned === 8 && acc.limit === 8 && acc.customLimit === true, 'limit: shown to the master');

  // suspended: out at once, even with a token in hand
  await call('PATCH', '/api/admin/accounts/ana', { status: 'suspended' }, admin);
  r = await call('GET', '/api/content', {}, wt, ana.token); check(r.status === 403 && (r.body as any).error === 'account_suspended', 'suspend: out of the repertoire');
  r = await call('GET', '/api/mine', {}, undefined, ana.token); check(r.status === 403, 'suspend: no own repertoires');
  r = await call('GET', '/api/me', {}, undefined, ana.token); check((r.body as any).status === 'suspended', 'suspend: told why');
  await call('PATCH', '/api/admin/accounts/ana', { status: 'approved' }, admin);
  r = await call('GET', '/api/content', {}, wt, ana.token); check(r.status === 200, 'suspend: back after reactivation');

  /* ---------- delete and restore ---------- */
  r = await call('DELETE', `/api/mine/${mine}`, {}, undefined, ana.token); check(r.status === 200, 'delete: own');
  r = await call('GET', '/api/mine', {}, undefined, ana.token); check(!(r.body as any).worlds.some((w: any) => w.id === mine), 'delete: gone from the list');
  r = await call('GET', '/api/content', {}, wt, ana.token); check(r.status === 401 && (r.body as any).error === 'world_closed', 'delete: closed');
  r = await call('POST', '/api/enter', { world: mine }, undefined, ana.token); check(r.status === 404, 'delete: cannot enter');
  r = await call('GET', '/api/admin/overview', {}, admin);
  const dw = (r.body as any).worlds.find((w: any) => w.id === mine);
  check(!!dw?.deletedAt && dw.owner === 'ana' && dw.ownerName === 'Ana' && dw.keyless === true, 'delete: the master still sees it');
  r = await call('POST', `/api/admin/worlds/${mine}/restore`, {}, admin); check(r.status === 200, 'restore');
  r = await call('GET', '/api/mine', {}, undefined, ana.token); check((r.body as any).worlds.some((w: any) => w.id === mine), 'restore: back in the owner\'s list');
  // purged after the waiting time
  const gone = (await kv.get<any>(`tr:w:${mine}`))!;
  await call('DELETE', `/api/mine/${mine}`, {}, undefined, ana.token);
  await kv.set(`tr:w:${mine}`, { ...(await kv.get<any>(`tr:w:${mine}`)), deletedAt: new Date(Date.now() - 31 * 864e5).toISOString() });
  r = await call('GET', '/api/admin/overview', {}, admin);
  check(!(r.body as any).worlds.some((w: any) => w.id === mine) && (await kv.get(`tr:w:${mine}`)) === null && gone.reps.length === 1, 'delete: purged after 30 days');

  /* ---------- the master gives a repertoire to someone ---------- */
  r = await call('POST', `/api/admin/worlds/${wk}/owner`, { owner: 'nadie-aqui' }, admin); check(r.status === 404, 'owner: the account must exist');
  r = await call('POST', `/api/admin/worlds/${wk}/owner`, { owner: '@Antiguo' }, admin); check(r.status === 200, 'owner: assigned');
  r = await call('GET', '/api/mine', {}, undefined, old.token);
  check((r.body as any).worlds.some((w: any) => w.id === wk && w.color === 'b'), 'owner: in their list');
  r = await call('POST', '/api/enter', { world: wk }, undefined, old.token); check(r.status === 200, 'owner: enters without the key');
  const ot = (r.body as any).token;
  r = await call('GET', '/api/content', {}, ot, old.token); check((r.body as any).own?.limit === OWN.lines, 'owner: can edit');
  r = await call('POST', '/api/enter', { password: 'benko-2026' }, undefined, ana.token); check(r.status === 200, 'owner: the key still works for the others');
  r = await call('POST', '/api/enter', { password: 'benko-2026', name: 'Invitado' });
  check(r.status === 401 && (r.body as any).error === 'account_required', 'owner: no guests');
  // problems already there never block an edit of other lines
  const legacy = await kv.get<any>(`tr:rep:${(await kv.get<any>(`tr:w:${wk}`)).reps[0].id}`);
  const bad1 = { id: 'old1', event: '', white: 'Vieja', black: '', uci: uciOf('d4 Nf6 c4 e6') };
  await kv.set(`tr:rep:${(await kv.get<any>(`tr:w:${wk}`)).reps[0].id}`, { lines: [...legacy.lines, bad1] });
  const wdoc = await kv.get<any>(`tr:w:${wk}`);
  r = await call('PUT', `/api/mine/${wk}/reps/${wdoc.reps[0].id}`, { ver: wdoc.ver ?? 0, lines: [...legacy.lines.map((l: Line) => ({ ...l, white: 'Renombrada' })), bad1] }, undefined, old.token);
  check(r.status === 200, 'owner: old problems do not block renaming');
  r = await call('POST', `/api/admin/worlds/${wk}/owner`, { owner: null }, admin); check(r.status === 200, 'owner: back to the master');
  r = await call('GET', '/api/mine', {}, undefined, old.token); check(!(r.body as any).worlds.some((w: any) => w.id === wk), 'owner: gone from their list');
  r = await call('GET', '/api/content', {}, ot, old.token); check(r.status === 200 && !(r.body as any).own, 'owner: no longer edits (the key world stays open to them)');

  /* ---------- deleting an account gives its repertoires back to the master ---------- */
  const keep = ((await call('POST', '/api/mine', { name: 'Para el maestro', color: 'w' }, undefined, old.token)).body as any).world.id;
  r = await call('DELETE', '/api/me', {}, undefined, old.token); check(r.status === 200, 'account deleted');
  r = await call('GET', '/api/admin/overview', {}, admin);
  const kept = (r.body as any).worlds.find((w: any) => w.id === keep);
  check(!!kept && kept.owner === null, 'account deleted: its repertoires stay, with the master');

  /* ---------- 1b: chapters, moving lines, the activity log ---------- */
  {
    const cl = await login('Capitulos');
    await call('PATCH', '/api/admin/accounts/capitulos', { status: 'approved' }, admin);
    const id = ((await call('POST', '/api/mine', { name: 'Negras', color: 'b' }, undefined, cl.token)).body as any).world.id;
    const put = (ver: number, reps: any[]) => call('PUT', `/api/mine/${id}`, { ver, reps }, undefined, cl.token);
    const benko = parseLines(BENKO).lines;
    const dutch = [L('d1', 'Holandesa', 'd4 f5 c4 Nf6'), L('d2', 'Holandesa · 2...e6', 'd4 f5 c4 e6')];
    r = await put(0, [{ id: 'new1', name: 'Benko', color: 'b', lines: benko }, { id: 'new2', name: 'Holandesa', color: 'w', lines: dutch }]);
    check(r.status === 200 && (r.body as any).ver === 1 && (r.body as any).reps.length === 2 && !(r.body as any).reps[0].id.startsWith('new'), 'chapters: two at once, with real ids');
    let reps = (r.body as any).reps as { id: string; name: string; color: 'w' | 'b' }[];
    const [cb, cd] = reps.map((x) => x.id);
    r = await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin);
    let ev = (r.body as any).events as { text: string; name: string }[];
    check(ev.some((e) => e.text === 'Creó el capítulo «Benko»') && ev.some((e) => e.text.startsWith('Añadió 5 líneas')) && ev.some((e) => e.text.startsWith('Creó el repertorio «Negras»')) && ev[0].name === 'Capitulos', 'log: creation and additions, with who');
    // the Dutch as black would contradict the Benko (1...f5 against 1...Nf6), across chapters
    r = await put(1, [{ id: cb, name: 'Benko', color: 'b', lines: benko }, { id: cd, name: 'Holandesa', color: 'b', lines: dutch }]);
    check(r.status === 400 && (r.body as any).message.includes('1...f5') && (r.body as any).message.includes('1...Nf6'), 'chapters: a contradiction between chapters is refused');
    // white it stays: renamed, and first
    r = await put(1, [{ id: cd, name: 'Contra la Holandesa', color: 'w', lines: [L('d1', 'Holandesa', 'd4 f5 c4 Nf6')] }, { id: cb, name: 'Benko', color: 'b', lines: benko }]);
    check(r.status === 200 && (r.body as any).reps[0].name === 'Contra la Holandesa' && (r.body as any).reps[0].color === 'w', 'chapters: rename, recolour, reorder');
    r = await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin);
    ev = (r.body as any).events;
    check(['Renombró el capítulo «Holandesa» → «Contra la Holandesa»', 'Reordenó los capítulos'].every((t) => ev.some((e) => e.text === t)) && ev.some((e) => e.text.startsWith('Borró la línea «Holandesa · 2...e6»')), 'log: chapter changes and a deleted line');
    // move a line between chapters of the same colour; a new chapter
    const moved = benko[2];
    r = await put(2, [
      { id: cd, name: 'Contra la Holandesa', color: 'w', lines: [L('d1', 'Holandesa', 'd4 f5 c4 Nf6')] },
      { id: cb, name: 'Benko', color: 'b', lines: benko.slice(0, 2) },
      { id: 'new', name: 'Benko 4.Nf3', color: 'b', lines: [moved] },
    ]);
    check(r.status === 200 && (r.body as any).reps.length === 3 && (r.body as any).reps[2].lineCount === 1, 'chapters: a line moved to a new chapter');
    reps = (r.body as any).reps;
    ev = ((await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin)).body as any).events;
    check(ev.some((e: any) => e.text === 'Creó el capítulo «Benko 4.Nf3»') && ev.some((e: any) => e.text === 'Movió «Benko · Aceptada · 4.Nf3» a «Benko 4.Nf3»'), 'log: a line taken to a new chapter');
    // moving it back to an existing chapter is told as a move
    r = await put(3, [
      { id: cd, name: 'Contra la Holandesa', color: 'w', lines: [L('d1', 'Holandesa', 'd4 f5 c4 Nf6')] },
      { id: cb, name: 'Benko', color: 'b', lines: benko.slice(0, 2) },
      { id: reps[2].id, name: 'Benko 4.Nf3', color: 'b', lines: [] },
    ]);
    check(r.status === 200, 'chapters: a chapter may be empty');
    r = await put(4, [
      { id: cd, name: 'Contra la Holandesa', color: 'w', lines: [L('d1', 'Holandesa', 'd4 f5 c4 Nf6')] },
      { id: cb, name: 'Benko', color: 'b', lines: benko.slice(0, 2) },
      { id: reps[2].id, name: 'Benko 4.Nf3', color: 'b', lines: [moved] },
    ]);
    ev = ((await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin)).body as any).events;
    check(r.status === 200 && ev[0].text.startsWith('Añadió 1 línea'), 'log: a line added to a chapter');
    r = await put(5, [
      { id: cd, name: 'Contra la Holandesa', color: 'w', lines: [L('d1', 'Holandesa', 'd4 f5 c4 Nf6')] },
      { id: cb, name: 'Benko', color: 'b', lines: [...benko.slice(0, 2), moved] },
      { id: reps[2].id, name: 'Benko 4.Nf3', color: 'b', lines: [] },
    ]);
    ev = ((await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin)).body as any).events;
    check(r.status === 200 && ev[0].text.startsWith('Movió «Benko · Aceptada · 4.Nf3» a «Benko»'), 'log: a move between chapters');
    // delete a chapter
    r = await put(6, [{ id: cd, name: 'Contra la Holandesa', color: 'w', lines: [L('d1', 'Holandesa', 'd4 f5 c4 Nf6')] }, { id: cb, name: 'Benko', color: 'b', lines: [...benko.slice(0, 2), moved] }]);
    ev = ((await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin)).body as any).events;
    check(r.status === 200 && ev[0].text === 'Borró el capítulo «Benko 4.Nf3» (0 líneas)' && (await kv.get(`tr:rep:${reps[2].id}`)) === null, 'chapters: deleted, with its content');
    // refused: stale version, unknown chapter, too many chapters, a colour that leaves a line without your moves
    r = await put(6, []); check(r.status === 409, 'chapters: stale version');
    r = await put(7, [{ id: 'nope', name: 'X', color: 'b', lines: [] }]); check(r.status === 409, 'chapters: unknown chapter');
    r = await put(7, Array.from({ length: 11 }, (_, i) => ({ id: 'new' + i, name: 'C' + i, color: 'b', lines: [] }))); check(r.status === 400 && (r.body as any).error === 'too_many_chapters', 'chapters: at most 10');
    r = await put(7, [{ id: cd, name: 'Contra la Holandesa', color: 'b', lines: [L('d1', 'Holandesa', 'd4')] }, { id: cb, name: 'Benko', color: 'b', lines: [...benko.slice(0, 2), moved] }]);
    check(r.status === 400 && (r.body as any).message.includes('ninguna jugada'), 'chapters: recolouring re-checks the lines');
    r = await put(7, [{ id: cd, name: 'Contra la Holandesa', color: 'w', lines: [] }]); check(r.status === 200, 'chapters: deleting every line and chapter but one');
    r = await call('PUT', `/api/mine/${id}`, { ver: 8, reps: [] }, undefined, old.token); check(r.status === 401 || r.status === 404, 'chapters: only the owner');
    // master's actions are logged too
    await call('POST', `/api/admin/worlds/${id}/owner`, { owner: null }, admin);
    ev = ((await call('GET', '/api/admin/worlds/' + id + '/log', {}, admin)).body as any).events;
    check(ev[0].text === 'Lo devolvió al maestro' && ev[0].name === 'Maestro', 'log: the master\'s changes');
    r = await call('GET', '/api/admin/worlds/' + id + '/log', {}, undefined, cl.token); check(r.status === 401, 'log: only the master reads it');
    // describeChanges on its own: an extension and a trim
    const ch = (lines: Line[]) => [{ id: 'c', name: 'C', color: 'b' as const, lines }];
    const base = L('x', 'Base', 'd4 Nf6 c4 c5');
    check(describeChanges(ch([base]), ch([L('y', 'Base', 'd4 Nf6 c4 c5 d5 b5')])).join() === 'Alargó «Base»', 'describe: an import that extends a line');
    check(describeChanges(ch([base]), ch([{ ...base, uci: base.uci.split(' ').slice(0, 2).join(' ') }])).join() === 'Recortó «Base»', 'describe: a trim');
    check(describeChanges(ch([base]), ch([{ ...base, white: 'Otra' }])).join() === 'Renombró «Base» → «Otra»', 'describe: a rename');
    check(describeChanges(ch([base]), [{ id: 'c', name: 'C', color: 'w', lines: [base] }]).join() === 'Cambió el capítulo «C» a blancas', 'describe: a chapter recoloured');
  }


  /* ---------- phase 2: sharing by invitation ---------- */
  {
    const approve = (id: string) => call('PATCH', `/api/admin/accounts/${id}`, { status: 'approved' }, admin);
    const profe = await login('Profe'); await approve('profe');
    const alu = await login('Alumno'); await approve('alumno');
    const nov = await login('Novato');                       // signed in, not approved yet
    const sid = ((await call('POST', '/api/mine', { name: 'Benko compartida', color: 'b' }, undefined, profe.token)).body as any).world.id;
    const chapter = ((await call('PUT', `/api/mine/${sid}/reps/new`, { ver: 0, lines: parseLines(BENKO).lines }, undefined, profe.token)).body as any).rep.id;
    const members = (body: any) => body.members.map((m: any) => m.id).sort().join();

    // invite: an account that signed in, one that never did, one that doesn't exist, the owner, a repeat
    r = await call('POST', `/api/mine/${sid}/members`, { users: ['Alumno', '@Futuro', 'NadieExiste', 'Profe', 'alumno', 'Novato'] }, undefined, profe.token);
    let b = r.body as any;
    check(r.status === 200 && b.added.join() === 'Alumno,Novato' && b.waiting.join() === 'futuro' && b.unknown.join() === 'NadieExiste' && b.already.join() === 'Profe', 'invite: added, waiting, unknown, already in');
    check(members(b) === 'alumno,novato' && b.pending[0].id === 'futuro' && b.pending.length === 1, 'invite: members and waiting invitations listed');
    r = await call('GET', `/api/mine/${sid}/members`, {}, undefined, profe.token);
    check((r.body as any).pending[0].id === 'futuro' && (r.body as any).pending[0].by === 'Profe', 'invite: who invited');
    r = await call('POST', `/api/mine/${sid}/members`, { users: [] }, undefined, profe.token); check(r.status === 400, 'invite: nobody named');
    r = await call('POST', `/api/mine/${sid}/members`, { users: ['Ana'] }, undefined, alu.token); check(r.status === 404 || r.status === 403, 'invite: only the owner');
    // the invited account sees it, marked new, and enters without a key
    r = await call('GET', '/api/mine', {}, undefined, alu.token);
    let sh = (r.body as any).shared.find((w: any) => w.id === sid);
    check(sh?.isNew === true && sh.ownerName === 'Profe' && sh.copyable === true && sh.color === 'b', 'shared: appears, marked new');
    r = await call('POST', '/api/enter', { world: sid }, undefined, alu.token); check(r.status === 200, 'shared: enters without a key');
    let at = (r.body as any).token;
    r = await call('GET', '/api/content', {}, at, alu.token);
    b = r.body as any;
    check(r.status === 200 && b.own?.creator === false && b.share?.ownerName === 'Profe' && b.share.role === 'collab' && b.reps[0].lines.length === 3, 'shared: content, and a collaborator by default');
    check(b.coverage.canEdit === true && b.coverage.canDepurate === true, 'shared: a collaborator changes the analysis and depurates');
    r = await call('GET', '/api/mine', {}, undefined, alu.token);
    check((r.body as any).shared.find((w: any) => w.id === sid)?.isNew === false, 'shared: no longer new once opened');
    // whoever has it edits it: lines and chapters (named in the log), but not its name, its people or its deletion
    const three = (await kv.get<any>(`tr:rep:${chapter}`)).lines;
    r = await call('PUT', `/api/mine/${sid}/reps/${chapter}`, { ver: 1, lines: three.slice(0, 2) }, undefined, alu.token);
    check(r.status === 200 && (r.body as any).ver === 2 && (await kv.get<any>(`tr:rep:${chapter}`)).lines.length === 2, 'collaborator: edits the lines');
    const logOf = async (id: string) => ((await call('GET', `/api/admin/worlds/${id}/log`, {}, admin)).body as any).events as { text: string; name: string }[];
    check((await logOf(sid))[0].name === 'Alumno', 'collaborator: the log says who');
    r = await call('PUT', `/api/mine/${sid}/reps/${chapter}`, { ver: 2, lines: three }, undefined, profe.token);
    check(r.status === 200 && (r.body as any).ver === 3, 'collaborator: the owner sees the change (same version)');
    r = await call('PATCH', `/api/mine/${sid}`, { name: 'Mía' }, undefined, alu.token); check(r.status === 404, 'collaborator: does not rename it');
    r = await call('DELETE', `/api/mine/${sid}`, {}, undefined, alu.token); check(r.status === 404, 'collaborator: does not delete it');
    r = await call('GET', `/api/mine/${sid}/members`, {}, undefined, profe.token);
    check((r.body as any).members.every((m: any) => m.role === 'collab'), 'collaborator: the owner sees the role');
    // the master leaves someone as Visualizador: trains it and depurates it, changes nothing
    r = await call('POST', `/api/admin/worlds/${sid}/access`, { member: 'lichess:alumno', access: 'viewer' }, admin);
    check(r.status === 200 && (r.body as any).member.role === 'viewer' && (r.body as any).member.invitedBy === 'Profe', 'viewer: set by the master (the invitation is kept)');
    r = await call('PUT', `/api/mine/${sid}/reps/${chapter}`, { ver: 3, lines: three.slice(0, 1) }, undefined, alu.token);
    check(r.status === 403 && (r.body as any).error === 'viewer_only', 'viewer: does not edit');
    r = await call('GET', '/api/content', {}, at, alu.token); b = r.body as any;
    check(!b.own && b.share.role === 'viewer' && b.coverage.canEdit === false && b.coverage.canDepurate === true, 'viewer: read-only, can depurate');
    r = await call('POST', '/api/coverage', { door: { color: 'b', key: null } }, at, alu.token); check(r.status === 403 && (r.body as any).error === 'viewer_only', 'viewer: does not change the analysis');
    r = await call('POST', '/api/order', { on: false }, at, alu.token); check(r.status === 403, 'viewer: does not change «Orden indistinto»');
    r = await call('POST', '/api/order', { checked: [] }, at, alu.token); check(r.status === 200, 'viewer: a depuración sends its checks');
    r = await call('GET', '/api/mine', {}, undefined, alu.token); check((r.body as any).shared.find((w: any) => w.id === sid)?.role === 'viewer', 'viewer: listed as such');
    check((await logOf(sid))[0].text === 'Dejó solo para entrenar a Alumno', 'viewer: in the log');
    r = await call('POST', `/api/admin/worlds/${sid}/access`, { member: 'lichess:profe', access: 'viewer' }, admin); check(r.status === 400, 'roles: not for whoever created it');
    r = await call('POST', `/api/admin/worlds/${sid}/access`, { member: 'lichess:alumno', access: 'jefe' }, admin); check(r.status === 400, 'roles: only the three');
    r = await call('POST', `/api/admin/worlds/${sid}/access`, { member: 'lichess:alumno', access: 'collab' }, admin);
    r = await call('GET', '/api/content', {}, at, alu.token); check((r.body as any).own?.creator === false, 'collaborator: again');
    // an invitation doesn't approve: the master sees who invited
    r = await call('GET', '/api/admin/accounts', {}, admin);
    check((r.body as any).accounts.find((x: any) => x.id === 'novato')?.invitedBy === 'Profe', 'invite: the master sees «Invitado por»');
    r = await call('POST', '/api/enter', { world: sid }, undefined, nov.token); check(r.status === 403 && (r.body as any).error === 'account_new', 'invite: not approved yet, no entry');
    // the one who never signed in gets it at the first sign-in
    const fut = await login('Futuro');
    check(fut.status === 'new', 'invite: a first sign-in still waits for approval');
    r = await call('GET', `/api/mine/${sid}/members`, {}, undefined, profe.token);
    check(members(r.body) === 'alumno,futuro,novato' && (r.body as any).pending.length === 0, 'invite: the waiting invitation became a membership');
    await approve('futuro');
    r = await call('GET', '/api/mine', {}, undefined, fut.token);
    check((r.body as any).shared.some((w: any) => w.id === sid && w.isNew), 'invite: there once approved');
    // the master's invitation approves the account, now or at the first sign-in
    const esp = await login('Esperando'); await call('POST', '/api/me/request', {}, undefined, esp.token);
    r = await call('POST', `/api/admin/worlds/${wk}/members`, { users: ['Esperando', 'Maestrado'] }, admin);
    check(r.status === 200 && (r.body as any).added.join() === 'Esperando' && (r.body as any).waiting.join() === 'maestrado', 'master invite: added and waiting');
    r = await call('GET', '/api/me', {}, undefined, esp.token);
    check((r.body as any).status === 'approved' && !(await kv.smembers('tr:req')).includes('esperando'), 'master invite: approves');
    check((await login('Maestrado')).status === 'approved', 'master invite: approved at the first sign-in');
    // cancel a waiting invitation
    await call('POST', `/api/mine/${sid}/members`, { users: ['Tardio'] }, undefined, profe.token);
    r = await call('DELETE', `/api/mine/${sid}/members/tardio`, {}, undefined, profe.token);
    check(r.status === 200 && (r.body as any).pending.length === 0, 'invite: cancelled');
    const tar = await login('Tardio'); await approve('tardio');
    r = await call('GET', '/api/mine', {}, undefined, tar.token); check((r.body as any).shared.length === 0, 'invite: a cancelled one gives nothing');
    // take someone out: out at once, back when invited again
    r = await call('DELETE', `/api/mine/${sid}/members/profe`, {}, undefined, profe.token); check(r.status === 400, 'remove: not the owner');
    r = await call('DELETE', `/api/mine/${sid}/members/alumno`, {}, undefined, profe.token);
    check(r.status === 200 && members(r.body) === 'futuro,novato', 'remove: gone from the list');
    r = await call('GET', '/api/content', {}, at, alu.token); check(r.status === 403 && (r.body as any).error === 'access_blocked', 'remove: out at once');
    r = await call('GET', '/api/mine', {}, undefined, alu.token); check(!(r.body as any).shared.some((w: any) => w.id === sid), 'remove: gone from «Compartidos conmigo»');
    r = await call('DELETE', `/api/mine/${sid}/members/alumno`, {}, undefined, profe.token); check(r.status === 404, 'remove: already out');
    let ev = ((await call('GET', `/api/admin/worlds/${sid}/log`, {}, admin)).body as any).events;
    check(ev[0].text === 'Quitó a Alumno' && ev.some((e: any) => e.text.startsWith('Invitó a «Alumno»')), 'log: invitations and removals');
    r = await call('POST', `/api/mine/${sid}/members`, { users: ['alumno'] }, undefined, profe.token);
    check((r.body as any).added.join() === 'Alumno', 'remove: invited again');
    r = await call('GET', '/api/content', {}, at, alu.token); check(r.status === 200, 'remove: back in');
    // copy: up to OWN.lines, only if the owner allows it
    const ids = (await kv.get<any>(`tr:rep:${chapter}`)).lines.map((l: Line) => l.id);
    r = await call('POST', '/api/mine/copy', { from: sid, name: 'Mi Benko', pick: { [chapter]: ids.slice(0, 2) } }, undefined, alu.token);
    b = r.body as any;
    check(r.status === 200 && b.world.lineCount === 2 && b.world.color === 'b', 'copy: chosen lines into a repertoire of one\'s own');
    r = await call('GET', '/api/mine', {}, undefined, alu.token);
    check((r.body as any).worlds.some((w: any) => w.id === b.world.id), 'copy: in «Míos»');
    r = await call('POST', '/api/mine/copy', { from: sid, name: 'Nada', pick: {} }, undefined, alu.token); check(r.status === 400, 'copy: at least one line');
    r = await call('POST', '/api/mine/copy', { from: sid, name: 'Ajena', pick: { [chapter]: ids } }, undefined, tar.token); check(r.status === 403, 'copy: only someone it is shared with');
    r = await call('PATCH', `/api/mine/${sid}`, { copyable: false }, undefined, profe.token); check(r.status === 200 && (r.body as any).world.copyable === false, 'copy: the owner turns it off');
    r = await call('POST', '/api/mine/copy', { from: sid, name: 'Otra', pick: { [chapter]: ids.slice(0, 1) } }, undefined, alu.token);
    check(r.status === 200, 'copy: a collaborator copies it anyway (it is theirs too)');
    await call('POST', `/api/admin/worlds/${sid}/access`, { member: 'lichess:alumno', access: 'viewer' }, admin);
    r = await call('POST', '/api/mine/copy', { from: sid, name: 'Otra', pick: { [chapter]: ids } }, undefined, alu.token);
    check(r.status === 403 && (r.body as any).error === 'not_copyable', 'copy: refused to a viewer when not allowed');
    r = await call('GET', '/api/content', {}, at, alu.token); check((r.body as any).share?.copyable === false, 'copy: the member sees it is not allowed');
    // leave
    r = await call('DELETE', `/api/shared/${sid}`, {}, undefined, alu.token); check(r.status === 200, 'leave: done');
    r = await call('GET', '/api/content', {}, at, alu.token); check(r.status === 403 && (r.body as any).error === 'not_member', 'leave: out');
    r = await call('GET', '/api/mine', {}, undefined, alu.token); check(!(r.body as any).shared.some((w: any) => w.id === sid), 'leave: not listed');
    r = await call('DELETE', `/api/shared/${sid}`, {}, undefined, alu.token); check(r.status === 404, 'leave: already out');
    r = await call('DELETE', `/api/shared/${sid}`, {}, undefined, profe.token); check(r.status === 404, 'leave: the owner cannot leave');
    ev = ((await call('GET', `/api/admin/worlds/${sid}/log`, {}, admin)).body as any).events;
    check(ev[0].text === 'Salió del repertorio' && ev[0].name === 'Alumno', 'log: leaving');
    // the repertoires entered with a key before appear in «Compartidos conmigo» (filled once)
    const viejo = await login('Viejo'); await approve('viejo');
    const vdoc = (await kv.get<any>('tr:u:viejo'))!;
    await kv.hset(`tr:wm:${wk}`, 'lichess:viejo', { id: 'lichess:viejo', kind: 'account', name: 'Viejo', first: vdoc.createdAt, last: vdoc.createdAt, entered: true });
    r = await call('GET', '/api/mine', {}, undefined, viejo.token);
    check((r.body as any).shared.some((w: any) => w.id === wk && w.ownerName === 'tu entrenador'), 'shared: repertoires entered before, from the master');
    // the master takes someone out: also gone from their list
    await call('POST', `/api/admin/worlds/${wk}/access`, { member: 'lichess:viejo', blocked: true }, admin);
    r = await call('GET', '/api/mine', {}, undefined, viejo.token); check(!(r.body as any).shared.some((w: any) => w.id === wk), 'shared: blocked by the master, gone');
    // at most 100 people per repertoire (the master has no daily limit)
    const many = Array.from({ length: 150 }, (_, i) => 'gente' + i);
    let full = 0;
    for (let i = 0; i < 150; i += 50) {
      r = await call('POST', `/api/admin/worlds/${sid}/members`, { users: many.slice(i, i + 50) }, admin);
      if (r.status === 400 && (r.body as any).error === 'too_many_members') full++;
    }
    r = await call('GET', `/api/mine/${sid}/members`, {}, undefined, profe.token);
    check(full >= 1 && (r.body as any).members.length + (r.body as any).pending.length <= OWN.members, 'invite: at most 100 people');
    // at most 50 invitations a day per account
    const sid2 = ((await call('POST', '/api/mine', { name: 'Otra', color: 'w' }, undefined, profe.token)).body as any).world.id;
    r = await call('POST', `/api/mine/${sid2}/members`, { users: Array.from({ length: 50 }, (_, i) => 'diario' + i) }, undefined, profe.token);
    check(r.status === 429, 'invite: a daily limit per account');
    // a deleted repertoire takes its waiting invitations with it
    await call('POST', `/api/mine/${sid2}/members`, {}, undefined, profe.token);
    await kv.del('tr:rl:invite:u:profe');
    await call('POST', `/api/mine/${sid2}/members`, { users: ['Pendiente'] }, undefined, profe.token);
    await call('DELETE', `/api/mine/${sid2}`, {}, undefined, profe.token);
    await kv.set(`tr:w:${sid2}`, { ...(await kv.get<any>(`tr:w:${sid2}`)), deletedAt: new Date(Date.now() - 31 * 864e5).toISOString() });
    await call('GET', '/api/admin/overview', {}, admin);
    check((await kv.hget('tr:inv:pendiente', sid2)) === null, 'invite: purged with its repertoire');
    const pen = await login('Pendiente'); await approve('pendiente');
    r = await call('GET', '/api/mine', {}, undefined, pen.token); check(r.status === 200 && (r.body as any).shared.length === 0, 'invite: nothing from a deleted repertoire');

    /* the keys: only with an account, and only until the transition ends */
    r = await call('GET', '/api/admin/config', {}, admin);
    const until = (r.body as any).keysUntil;
    check((r.body as any).keysActive === true && Math.abs(Date.parse(until) - Date.now() - OWN.keysDays * 864e5) < 864e5 * 1.01, 'keys: 14 days of transition');
    r = await call('GET', '/api/mine', {}, undefined, tar.token); check((r.body as any).keysUntil === until, 'keys: the student sees until when');
    r = await call('POST', '/api/enter', { password: 'benko-2026' }, undefined, tar.token);
    check(r.status === 200, 'keys: an approved account still enters with a key');
    r = await call('GET', '/api/mine', {}, undefined, tar.token); check((r.body as any).shared.some((w: any) => w.id === wk), 'keys: and keeps it in «Compartidos conmigo»');
    r = await call('PATCH', '/api/admin/config', { keysUntil: 'mañana' }, admin); check(r.status === 400, 'keys: a date is needed');
    r = await call('PATCH', '/api/admin/config', { keysUntil: new Date(Date.now() - 1000).toISOString() }, admin);
    check(r.status === 200 && (r.body as any).keysActive === false, 'keys: the master ends them now');
    r = await call('POST', '/api/enter', { password: 'benko-2026' }, undefined, pen.token);
    check(r.status === 410 && (r.body as any).error === 'keys_retired', 'keys: retired');
    r = await call('GET', '/api/mine', {}, undefined, tar.token); check((r.body as any).keysUntil === null, 'keys: no date once retired');
    r = await call('POST', '/api/enter', { world: wk }, undefined, tar.token); check(r.status === 200, 'keys: who entered with one stays in, without it');
    r = await call('PATCH', '/api/admin/config', { keysUntil: until }, admin); check((r.body as any).keysActive === true, 'keys: the master can extend them');
    r = await call('GET', '/api/admin/overview', {}, admin);
    check((r.body as any).worlds.find((w: any) => w.id === sid)?.copyable === false, 'overview: copyable');

    /* the master creates a repertoire without a key and shares it */
    r = await call('POST', '/api/admin/worlds', { name: 'Sin clave', emblem: 'rook', hue: 30 }, admin);
    const nk = (r.body as any).world?.id;
    check(r.status === 200 && !!(await call('GET', '/api/admin/overview', {}, admin)).body, 'master: a repertoire without a key');
    r = await call('POST', '/api/enter', { world: nk }, undefined, tar.token); check(r.status === 403 && (r.body as any).error === 'not_member', 'master: not shared yet');
    await call('POST', `/api/admin/worlds/${nk}/members`, { users: ['tardio'] }, admin);
    r = await call('POST', '/api/enter', { world: nk }, undefined, tar.token); check(r.status === 200, 'master: shared, in');
    r = await call('GET', '/api/mine', {}, undefined, tar.token); check((r.body as any).shared.find((w: any) => w.id === nk)?.ownerName === 'tu entrenador', 'master: shown as from the coach');
    r = await call('GET', `/api/admin/worlds/${nk}/members`, {}, admin); check((r.body as any).members[0]?.id === 'tardio' && (r.body as any).members[0].role === 'viewer', 'master: sees who has it');
    // what the master makes in the Sala is trained, not changed, unless the master says so (for all, or for one)
    const nt = ((await call('POST', '/api/enter', { world: nk }, undefined, tar.token)).body as any).token;
    r = await call('GET', '/api/content', {}, nt, tar.token); b = r.body as any;
    check(!b.own && b.share.role === 'viewer' && b.coverage.canDepurate === true, 'roles: the master\'s repertoires, Visualizador by default');
    r = await call('PUT', `/api/mine/${nk}/reps/new`, { ver: 0, lines: parseLines(BENKO).lines }, undefined, tar.token);
    check(r.status === 403 && (r.body as any).error === 'viewer_only', 'roles: so nobody changes them');
    r = await call('PATCH', `/api/admin/worlds/${nk}`, { memberRole: 'nadie' }, admin); check(r.status === 400, 'roles: only collab or viewer for everyone');
    r = await call('PATCH', `/api/admin/worlds/${nk}`, { memberRole: 'collab' }, admin); check(r.status === 200, 'roles: everyone a collaborator');
    r = await call('GET', '/api/admin/overview', {}, admin);
    check((r.body as any).worlds.find((w: any) => w.id === nk)?.memberRole === 'collab' && (r.body as any).worlds.find((w: any) => w.id === sid)?.memberRole === 'collab', 'roles: the default in the overview');
    r = await call('PUT', `/api/mine/${nk}`, { ver: 0, reps: [{ id: 'new', name: 'Benko', color: 'b', lines: parseLines(BENKO).lines }] }, undefined, tar.token);
    check(r.status === 200 && (await kv.get<any>(`tr:w:${nk}`)).reps.length === 1, 'roles: then they edit it');
    r = await call('POST', `/api/admin/worlds/${nk}/access`, { member: 'lichess:tardio', access: 'viewer' }, admin);
    r = await call('PUT', `/api/mine/${nk}/reps/new`, { ver: 1, lines: parseLines(BENKO).lines }, undefined, tar.token);
    check(r.status === 403, 'roles: one person can still be left as Visualizador');
    r = await call('POST', `/api/admin/worlds/${nk}/access`, { member: 'lichess:tardio', access: 'restricted' }, admin);
    r = await call('GET', '/api/content', {}, nt, tar.token); check(r.status === 403 && (r.body as any).error === 'access_blocked', 'roles: Restringir, out at once');
    r = await call('POST', `/api/admin/worlds/${nk}/access`, { member: 'lichess:tardio', access: 'viewer' }, admin);
    r = await call('GET', '/api/content', {}, nt, tar.token); check(r.status === 200 && (r.body as any).share.role === 'viewer', 'roles: back, as Visualizador');
    check((await logOf(nk))[0].text === 'Devolvió el acceso a Tardio (visualizador)', 'roles: in the log');
    r = await call('GET', `/api/admin/worlds/${nk}/members`, {}, undefined, tar.token); check(r.status === 401, 'master: only the master');
    r = await call('DELETE', `/api/admin/worlds/${nk}/members/tardio`, {}, admin); check(r.status === 200 && (r.body as any).members.length === 0, 'master: takes someone out');
  }

  console.log(`own repertoires: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
