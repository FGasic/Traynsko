#!/usr/bin/env node
/**
 * Full copy of Traynsko's database (every `tr:*` key, except rate limits) to a JSON file, and back.
 * Run it before deploying a change that touches stored data.
 *
 *   vercel env pull .env.local                       # the Upstash URL and token
 *   node --env-file=.env.local scripts/backup.mjs dump                      # → backup-YYYY-MM-DDTHH-MM.json
 *   node --env-file=.env.local scripts/backup.mjs dump mi-copia.json
 *   node --env-file=.env.local scripts/backup.mjs restore mi-copia.json --yes
 *
 * Restoring writes every key of the file back exactly as it was (strings, hashes, sets, sorted sets, lists).
 * Keys created after the copy are left alone. It asks for --yes because it overwrites live data.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const env = process.env;
// the Upstash integration may add a custom prefix (e.g. STORAGE_KV_REST_API_URL): accept any of them
const find = (names) => {
  for (const n of names) if (env[n]) return env[n];
  for (const n of names) { const k = Object.keys(env).find((x) => x.endsWith('_' + n) && env[x]); if (k) return env[k]; }
  return undefined;
};
const URL_ = find(['KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL']);
const TOKEN = find(['KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN']);
const SKIP = /^tr:(rl|ex):/;   // rate limits and the explorer cache: short-lived, not worth keeping

async function pipeline(commands) {
  if (!commands.length) return [];
  const r = await fetch(URL_.replace(/\/$/, '') + '/pipeline', {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error(`Upstash respondió ${r.status}: ${await r.text()}`);
  const out = await r.json();
  return out.map((x, i) => { if (x.error) throw new Error(`${commands[i][0]} ${commands[i][1] ?? ''}: ${x.error}`); return x.result; });
}
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function allKeys() {
  const keys = new Set();
  let cursor = '0';
  do {
    const [[next, batch]] = await pipeline([['SCAN', cursor, 'MATCH', 'tr:*', 'COUNT', '1000']]);
    cursor = String(next);
    for (const k of batch) if (!SKIP.test(k)) keys.add(k);
  } while (cursor !== '0');
  return [...keys].sort();
}

async function dump(file) {
  const keys = await allKeys();
  const data = {};
  for (const part of chunks(keys, 100)) {
    const types = await pipeline(part.map((k) => ['TYPE', k]));
    const reads = part.map((k, i) => {
      switch (types[i]) {
        case 'string': return ['GET', k];
        case 'hash': return ['HGETALL', k];
        case 'set': return ['SMEMBERS', k];
        case 'zset': return ['ZRANGE', k, '0', '-1', 'WITHSCORES'];
        case 'list': return ['LRANGE', k, '0', '-1'];
        default: return null;
      }
    });
    const values = await pipeline(reads.filter(Boolean));
    let j = 0;
    part.forEach((k, i) => { if (reads[i]) data[k] = { type: types[i], value: values[j++] }; });
  }
  const out = { at: new Date().toISOString(), keys: Object.keys(data).length, data };
  writeFileSync(file, JSON.stringify(out));
  console.log(`Copia guardada en ${file}: ${out.keys} claves.`);
}

async function restore(file) {
  const { data, at } = JSON.parse(readFileSync(file, 'utf8'));
  const entries = Object.entries(data);
  for (const part of chunks(entries, 50)) {
    const cmds = [];
    for (const [k, { type, value }] of part) {
      cmds.push(['DEL', k]);
      if (type === 'string') cmds.push(['SET', k, value]);
      else if (type === 'hash') { const flat = Array.isArray(value) ? value : Object.entries(value).flat(); if (flat.length) cmds.push(['HSET', k, ...flat]); }
      else if (type === 'set') { if (value.length) cmds.push(['SADD', k, ...value]); }
      else if (type === 'zset') { const args = []; for (let i = 0; i < value.length; i += 2) args.push(String(value[i + 1]), value[i]); if (args.length) cmds.push(['ZADD', k, ...args]); }
      else if (type === 'list') { if (value.length) cmds.push(['RPUSH', k, ...value]); }
    }
    await pipeline(cmds);
  }
  console.log(`Restauradas ${entries.length} claves de la copia del ${at}.`);
}

const [cmd, file, flag] = process.argv.slice(2);
if (!URL_ || !TOKEN) { console.error('Faltan las variables de Upstash (KV_REST_API_URL y KV_REST_API_TOKEN). Usa: vercel env pull .env.local'); process.exit(1); }
if (cmd === 'dump') await dump(file ?? `backup-${new Date().toISOString().slice(0, 16).replace(/:/g, '-')}.json`);
else if (cmd === 'restore' && file) {
  if (flag !== '--yes') { console.error('Restaurar sobrescribe los datos en vivo. Repite con --yes para confirmar.'); process.exit(1); }
  await restore(file);
} else { console.error('Uso: backup.mjs dump [archivo] | restore archivo --yes'); process.exit(1); }
