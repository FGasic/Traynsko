// "Entrar con Lichess": the browser runs OAuth2 + PKCE and hands the code to the server,
// which exchanges it and reads who the player is. Traynsko asks for no scopes (no email, no games, nothing to act
// with): the token gives access to nothing private. The server never stores it; it goes back to the player's device,
// which uses it only to consult Lichess's opening explorer (it requires a signed-in account) and revokes it on logout.
import { LICHESS_CLIENT_ID } from '../shared/atlas';

export interface LichessIdentity {
  id: string; username: string;
  /** the scope-less token from the login (for the opening explorer), and when it expires */
  token?: string; expiresAt?: string;
}
/** One explorer database's answer for a position, trimmed to what the line builder shows. */
export interface ExplorerData {
  white: number; draws: number; black: number;
  moves: { uci: string; san: string; white: number; draws: number; black: number; averageRating?: number }[];
  opening?: { eco: string; name: string } | null;
}
export type ExplorerDb = 'masters' | 'lichess';
export interface LichessClient {
  identify(code: string, verifier: string, redirectUri: string): Promise<LichessIdentity>;
  /** End a token (logout). Best effort. */
  revoke?(token: string): Promise<void>;
  /** Lichess's opening explorer, with the player's own token. Throws LichessError with the HTTP status. */
  explore?(db: ExplorerDb, fen: string, token: string): Promise<ExplorerData>;
  /** A public Lichess account by its username, or null when there is none (to invite someone who never signed in). */
  user?(name: string): Promise<LichessIdentity | null>;
}

export class LichessError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}

/** Explorer filters: master games; Lichess games of strong club players at real time controls. */
const EXPLORER_QUERY: Record<ExplorerDb, string> = {
  masters: 'moves=12&topGames=0',
  lichess: 'variant=standard&speeds=blitz,rapid,classical&ratings=1800,2000,2200,2500&moves=12&topGames=0&recentGames=0',
};

export function lichessClient(base = 'https://lichess.org', fetchImpl: typeof fetch = fetch, explorerBase = 'https://explorer.lichess.org'): LichessClient {
  return {
    async identify(code, verifier, redirectUri) {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: LICHESS_CLIENT_ID,
      });
      const tr = await fetchImpl(`${base}/api/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: form.toString(),
      });
      const tok = (await tr.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
      if (!tr.ok || !tok?.access_token) throw new LichessError(`token ${tr.status}`, tr.status);
      const auth = { Authorization: `Bearer ${tok.access_token}` };
      const ar = await fetchImpl(`${base}/api/account`, { headers: { ...auth, Accept: 'application/json' } });
      const acc = (await ar.json().catch(() => null)) as { id?: string; username?: string } | null;
      if (!ar.ok || !acc?.id || !acc.username) {
        await fetchImpl(`${base}/api/token`, { method: 'DELETE', headers: auth }).catch(() => {});
        throw new LichessError(`account ${ar.status}`, ar.status);
      }
      const days = tok.expires_in ? tok.expires_in / 86400 : 365;
      return {
        id: String(acc.id).toLowerCase(), username: String(acc.username),
        token: tok.access_token, expiresAt: new Date(Date.now() + days * 864e5).toISOString(),
      };
    },
    async revoke(token) {
      await fetchImpl(`${base}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    },
    async explore(db, fen, token) {
      const r = await fetchImpl(`${explorerBase}/${db}?${EXPLORER_QUERY[db]}&fen=${encodeURIComponent(fen)}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (!r.ok) throw new LichessError(`explorer ${r.status}`, r.status);
      const d = (await r.json().catch(() => null)) as any;
      if (!d || !Array.isArray(d.moves)) throw new LichessError('explorer answer', 502);
      const n = (x: unknown) => (typeof x === 'number' && isFinite(x) ? x : 0);
      return {
        white: n(d.white), draws: n(d.draws), black: n(d.black),
        moves: d.moves.slice(0, 12).map((m: any) => ({
          uci: String(m.uci ?? ''), san: String(m.san ?? ''), white: n(m.white), draws: n(m.draws), black: n(m.black),
          ...(m.averageRating ? { averageRating: n(m.averageRating) } : {}),
        })).filter((m: { uci: string }) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m.uci)),
        opening: d.opening && d.opening.name ? { eco: String(d.opening.eco ?? ''), name: String(d.opening.name) } : null,
      };
    },
    async user(name) {
      const r = await fetchImpl(`${base}/api/user/${encodeURIComponent(name)}`, { headers: { Accept: 'application/json' } });
      if (r.status === 404) return null;
      const acc = (await r.json().catch(() => null)) as { id?: string; username?: string; disabled?: boolean; closed?: boolean } | null;
      if (!r.ok || !acc?.id || !acc.username) throw new LichessError(`user ${r.status}`);
      if (acc.disabled || acc.closed) return null;
      return { id: String(acc.id).toLowerCase(), username: String(acc.username) };
    },
  };
}
