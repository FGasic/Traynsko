// Interface language. The Spanish text is the key: `t('Ajustes')` returns it as is in Spanish and the
// translation in any other language (a missing entry falls back to the Spanish text).
// Placeholders are positional: `t('Hay {0} líneas', n)`. `tx` takes elements as arguments too.
import { Fragment, h, type ComponentChildren } from 'preact';
import { setTranslator, tl, tr } from '../../shared/tr';
import en from './lang/en';
import ca from './lang/ca';
import fr from './lang/fr';
import de from './lang/de';
import it from './lang/it';
import ro from './lang/ro';

export type Lang = 'es' | 'en' | 'ca' | 'fr' | 'de' | 'it' | 'ro';

/** `name` is written in its own language, so anyone can find theirs. */
export const LANGS: { id: Lang; name: string; locale: string }[] = [
  { id: 'es', name: 'Español', locale: 'es-ES' },
  { id: 'en', name: 'English', locale: 'en-GB' },
  { id: 'ca', name: 'Català', locale: 'ca-ES' },
  { id: 'fr', name: 'Français', locale: 'fr-FR' },
  { id: 'de', name: 'Deutsch', locale: 'de-DE' },
  { id: 'it', name: 'Italiano', locale: 'it-IT' },
  { id: 'ro', name: 'Română', locale: 'ro-RO' },
];

const DICTS: Record<Lang, Record<string, string>> = { es: {}, en, ca, fr, de, it, ro };
const STORE = 'traynsko:lang';

/** The saved language, else the browser's (first supported one), else Spanish. */
export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORE);
    if (saved && saved in DICTS) return saved as Lang;
  } catch { /* private mode */ }
  const prefs = typeof navigator !== 'undefined' ? [...(navigator.languages ?? []), navigator.language] : [];
  for (const p of prefs) {
    const id = String(p || '').toLowerCase().split('-')[0];
    if (id in DICTS) return id as Lang;
  }
  return 'es';
}

let current: Lang = 'es';
let dict: Record<string, string> = DICTS.es;

export const getLang = (): Lang => current;

/** Switches the language for what is drawn from now on (the app re-renders its tree keyed by the language). */
export function setLang(l: Lang, save = true) {
  current = l in DICTS ? l : 'es';
  dict = DICTS[current];
  if (save) { try { localStorage.setItem(STORE, current); } catch { /* private mode */ } }
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  for (const fn of [...listeners]) fn(current);
}

const listeners = new Set<(l: Lang) => void>();
/** Calls `fn` whenever the language changes; returns the way to stop. */
export function onLang(fn: (l: Lang) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** BCP 47 tag for dates and numbers. */
export const locale = (): string => LANGS.find((x) => x.id === current)!.locale;

/**
 * One `{n}` hole. `{n|word}` is a count followed by its noun: Romanian wants «de» between a number from 20 up
 * and the noun («25 de linii»), so those dictionaries write `{0|linii}` and the rule is applied here.
 */
function hole(spec: string, arg: unknown): string {
  const [, word] = spec.split('|');
  const v = String(arg);
  if (word === undefined) return v;
  const n = Number(arg);
  return `${v}${current === 'ro' && Number.isFinite(n) && n !== 1 && (n % 100 === 0 || n % 100 >= 20) ? ' de ' : ' '}${word}`;
}

const fill = (s: string, args: (string | number)[]) => s.replace(/\{(\d+)(\|[^}]*)?\}/g, (m, i, w) => (args[+i] === undefined ? m : hole(i + (w ?? ''), args[+i])));

function translate(key: string, ...args: (string | number)[]): string {
  const s = dict[key] ?? key;
  return args.length ? fill(s, args) : s;
}

/** Like `t`, with elements (or any child) among the arguments; returns children. */
export function tx(key: string, ...args: ComponentChildren[]): ComponentChildren {
  const s = dict[key] ?? key;
  const parts = s.split(/\{(\d+(?:\|[^}]*)?)\}/);
  const out: ComponentChildren[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) { if (parts[i]) out.push(parts[i]); } else {
      const arg = args[parseInt(parts[i], 10)];
      out.push(parts[i].includes('|') && (typeof arg === 'number' || typeof arg === 'string') ? hole(parts[i], arg) : arg as ComponentChildren);
    }
  }
  return h(Fragment, null, ...(out as any[]));
}

/** Decimal separator: a comma everywhere but in English. */
export const decimal = (): string => (current === 'en' ? '.' : ',');
/** «1,4»: a number with fixed decimals in the language's separator. */
export const fixed = (x: number, digits: number): string => x.toFixed(digits).replace('.', decimal());
/** 12 345, with the language's grouping. */
export const num = (x: number): string => Math.round(x).toLocaleString(locale());

/** «1 línea», «3 líneas». Romanian puts «de» between a number from 20 up and the noun. */
export function plural(n: number, one: string, many: string): string {
  const w = tr(n === 1 ? one : many);
  if (current === 'ro' && n !== 1 && (n % 100 === 0 || n % 100 >= 20)) return `${n} de ${w}`;
  if (current === 'fr' && n === 0) return `0 ${tr(one)}`;
  return `${n} ${w}`;
}

// Only a browser picks its language; tests and the server stay in Spanish (Node also has a `navigator`).
setLang(typeof document === 'undefined' ? 'es' : detectLang(), false);

setTranslator(translate);
export { tl, tr };
