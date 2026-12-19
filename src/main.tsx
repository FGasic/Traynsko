import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { App } from './ui/App';
import { Guard } from './ui/Guard';
import { getLang, onLang } from './lib/i18n';

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements { piece: { class?: string; style?: Record<string, string> } }
  }
}

/** Draws the app again (keeping everything it holds) when the language changes. */
function Root() {
  const [, setLang] = useState(getLang());
  useEffect(() => onLang(setLang), []);
  return <Guard name="Traynsko"><App /></Guard>;
}

render(<Root />, document.getElementById('root')!);
