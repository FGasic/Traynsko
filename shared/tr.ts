// Translation hook shared by the app, the shared logic and the server. The app installs the real one
// (`src/lib/i18n.ts`); anywhere else (the server, the tests) it just fills the Spanish text.
export type Translate = (key: string, ...args: (string | number)[]) => string;

const fill: Translate = (key, ...args) => (args.length ? key.replace(/\{(\d+)\}/g, (m, i) => (args[+i] === undefined ? m : String(args[+i]))) : key);
let impl: Translate = fill;

export const setTranslator = (f: Translate) => { impl = f; };
export const tr: Translate = (key, ...args) => impl(key, ...args);

/** Marks a text defined outside a function (so it is found for translation) and returns it as is; translate it where it is shown: `tr(x.label)`. */
export const tl = (s: string): string => s;
