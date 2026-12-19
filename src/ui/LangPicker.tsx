// Language choice: a small menu with flags for the top corner of the cover, and the same list as a group of
// buttons for Ajustes. Both change the language of the whole app at once.
import { useEffect, useRef, useState } from 'preact/hooks';
import { LANGS, getLang, setLang, tr } from '../lib/i18n';
import { Flag } from './flags';

/** The flag and, on wide screens, the language code; opens a list of the seven languages. */
export function LangPicker({ class: cls = '' }: { class?: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const cur = LANGS.find((l) => l.id === getLang())!;

  useEffect(() => {
    if (!open) return;
    const root = wrap.current!;
    const down = (e: PointerEvent) => { if (!root.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();   // the cover also closes with Escape: this one only closes the list
      setOpen(false);
      root.querySelector<HTMLButtonElement>('.lang-btn')?.focus();
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    root.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);

  function move(e: KeyboardEvent) {
    const steps = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!steps) return;
    e.preventDefault();
    const items = [...wrap.current!.querySelectorAll<HTMLButtonElement>('.lang-menu button')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + steps + items.length) % items.length]?.focus();
  }

  return (
    <div class={`lang-wrap ${cls}`} ref={wrap}>
      <button type="button" class="lang-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${tr('Idioma')}: ${cur.name}`} title={`${tr('Idioma')}: ${cur.name}`} onClick={() => setOpen(!open)}>
        <Flag lang={cur.id} width={24} />
        <span class="lang-code">{cur.id.toUpperCase()}</span>
        <i class="lang-caret" aria-hidden="true" />
      </button>
      {open && (
        <div class="lang-menu" role="listbox" aria-label={tr('Idioma')} onKeyDown={move}>
          {LANGS.map((l) => (
            <button type="button" role="option" aria-selected={l.id === cur.id} class={l.id === cur.id ? 'on' : ''} lang={l.id} onClick={() => { setLang(l.id); setOpen(false); }}>
              <Flag lang={l.id} width={24} /><span>{l.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The same choice laid out in the open, for Ajustes. */
export function LangList() {
  return (
    <div class="lang-list" role="radiogroup" aria-label={tr('Idioma')}>
      {LANGS.map((l) => (
        <button type="button" role="radio" aria-checked={l.id === getLang()} class={l.id === getLang() ? 'on' : ''} lang={l.id} onClick={() => setLang(l.id)}>
          <Flag lang={l.id} width={24} /><span>{l.name}</span>
        </button>
      ))}
    </div>
  );
}
