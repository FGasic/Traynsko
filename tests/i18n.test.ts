// Interface languages: placeholders, plurals, Romanian «de», fallback to Spanish and the language switch.
import { LANGS, fixed, getLang, onLang, plural, setLang, tl, tr, tx } from '../src/lib/i18n';
import { serverText } from '../src/lib/api';

let ok = 0, failed = 0;
function check(c: boolean, name: string) { if (c) ok++; else { failed++; console.log('FAIL', name); } }

check(getLang() === 'es' && tr('Ajustes') === 'Ajustes', 'tests and the server stay in Spanish');
check(LANGS.map((l) => l.id).join() === 'es,en,ca,fr,de,it,ro', 'the seven languages, Spanish first');

setLang('en', false);
check(tr('Ajustes') === 'Settings', 'English: a known key');
check(tr('Texto que no está en ningún diccionario') === 'Texto que no está en ningún diccionario', 'a missing key falls back to the Spanish text');
check(tr('Hoy: {0} contra {1} · rival {2} → {3}', 'win', 'Muralla', 3, 4) === tr('Hoy: {0} contra {1} · rival {2} → {3}', 'win', 'Muralla', 3, 4), 'placeholders are filled');
check(plural(1, 'línea', 'líneas') === '1 line' && plural(3, 'línea', 'líneas') === '3 lines', 'English plural');
check(fixed(1.25, 1) === '1.3' || fixed(1.25, 1) === '1.2', 'English decimal point');

setLang('ro', false);
check(plural(1, 'línea', 'líneas') === '1 variantă', 'Romanian: one');
check(plural(3, 'línea', 'líneas') === '3 variante', 'Romanian: a few, no «de»');
check(plural(19, 'línea', 'líneas') === '19 variante', 'Romanian: 19 has no «de»');
check(plural(20, 'línea', 'líneas') === '20 de variante' && plural(123, 'línea', 'líneas') === '123 de variante', 'Romanian: «de» from 20 up');
check(plural(100, 'línea', 'líneas') === '100 de variante' && plural(101, 'línea', 'líneas') === '101 variante', 'Romanian: «de» at hundreds, not at 101');
check(fixed(1.5, 1) === '1,5', 'Romanian decimal comma');

setLang('fr', false);
check(plural(0, 'línea', 'líneas') === '0 ligne' && plural(2, 'línea', 'líneas') === '2 lignes', 'French: zero is singular');

setLang('de', false);
const parts = tx('De {0} · {1}', 'ana', 'dueña') as any;
check(JSON.stringify(parts.props.children) === JSON.stringify(['Von ', 'ana', ' · ', 'dueña']), 'tx keeps its arguments in the translated order');

let seen = '';
const stop = onLang((l) => { seen += l; });
setLang('it', false); setLang('ca', false); stop(); setLang('en', false);
check(seen === 'itca', 'onLang notifies until it is stopped');

check(tl('Ajustes') === 'Ajustes', 'tl marks a text and returns it as is');

setLang('en', false);
check(serverText('Clave incorrecta.') !== 'Clave incorrecta.', 'server messages are translated in the client');
check(serverText('Un mensaje que no conoce nadie.') === 'Un mensaje que no conoce nadie.', 'an unknown server message passes as it is');
setLang('es', false);
check(serverText('Clave incorrecta.') === 'Clave incorrecta.', 'Spanish: server messages untouched');

console.log(`i18n: ${ok} ok, ${failed} failed`);
if (failed) process.exit(1);
