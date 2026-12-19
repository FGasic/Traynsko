// Lists every Spanish text the app translates (the keys of src/lib/lang/*.ts) and checks the six dictionaries.
//   node scripts/i18n_keys.mjs            → check (exit 1 on a missing key, a stray key or a changed placeholder)
//   node scripts/i18n_keys.mjs --dump F   → write the key list to F (JSON)
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LANGS = ['en', 'ca', 'fr', 'de', 'it', 'ro'];
const SKIP = /(AdminRoom\.tsx|sounds-data\.ts|[/\\]lang[/\\]|[/\\]generated[/\\])/;

function files(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...files(rel));
    else if (/\.tsx?$/.test(e.name) && !SKIP.test(rel)) out.push(rel);
  }
  return out;
}

export function collect() {
  const keys = new Map(); // key → first place
  const bad = [];
  const add = (k, file, node) => { if (!keys.has(k)) keys.set(k, `${file}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`); };
  const lit = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);
  for (const file of [...files('src'), ...files('shared'), 'server/core.ts']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n) => {
      ts.forEachChild(n, visit);
      if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return;
      const f = n.expression.text;
      if (file === 'server/core.ts') {
        if (f === 'fail' && n.arguments[2]) {
          const t = lit(n.arguments[2]);
          if (t && /\s/.test(t)) add(t, file, n);
        }
        return;
      }
      if (f === 'tr' || f === 'tx' || f === 'tl') {
        const t = lit(n.arguments[0]);
        if (t !== null) { if (/\p{L}/u.test(t)) add(t, file, n); }
        else bad.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${f}(<not a literal>)`);
      } else if ((f === 'plural' || f === 'pluralOf') && n.arguments.length >= 3) {
        for (const i of [1, 2]) { const t = lit(n.arguments[i]); if (t !== null) add(t, file, n); }
      }
    };
    visit(sf);
  }
  // server messages that are only built from pieces (see serverText in src/lib/api.ts) are kept there with tl()
  return { keys, bad };
}

export const holes = (s) => (s.match(/\{\d+(?:\|[^}]*)?\}/g) ?? []).map((h) => h.replace(/\|.*\}/, '}')).sort().join(',');

async function dictionary(l) {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/lang', l + '.ts'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', js)(m, m.exports);
  return m.exports.default;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { keys, bad } = collect();
  const i = process.argv.indexOf('--dump');
  if (i > 0) { fs.writeFileSync(process.argv[i + 1], JSON.stringify([...keys.entries()].map(([k, w]) => ({ k, w })), null, 1)); console.log(keys.size, 'keys'); process.exit(0); }
  // tr(x) with a variable x is fine when x comes from a tl('…') table, which the scan already collects.
  let errors = 0;
  if (process.argv.includes('--verbose')) for (const b of bad) console.log('dynamic:', b);
  console.log(`${bad.length} dynamic tr() calls (their texts are marked with tl())`);
  for (const l of LANGS) {
    const d = await dictionary(l);
    const missing = [...keys.keys()].filter((k) => !(k in d));
    const stray = Object.keys(d).filter((k) => !keys.has(k));
    const wrong = Object.keys(d).filter((k) => keys.has(k) && holes(k) !== holes(d[k]));
    const empty = Object.keys(d).filter((k) => !String(d[k]).trim());
    for (const k of missing.slice(0, 5)) console.error(`${l}: missing «${k}» (${keys.get(k)})`);
    for (const k of stray.slice(0, 5)) console.error(`${l}: unused «${k}»`);
    for (const k of wrong.slice(0, 5)) console.error(`${l}: placeholders differ in «${k}»`);
    for (const k of empty.slice(0, 5)) console.error(`${l}: empty «${k}»`);
    console.log(`${l}: ${Object.keys(d).length}/${keys.size} keys` + (missing.length || stray.length || wrong.length || empty.length ? `, ${missing.length} missing, ${stray.length} unused, ${wrong.length} placeholder mismatches, ${empty.length} empty` : ''));
    errors += missing.length + stray.length + wrong.length + empty.length;
  }
  process.exit(errors ? 1 : 0);
}
