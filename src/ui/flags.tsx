// Flags drawn as SVG: Windows has no flag emoji (it shows two letters), and the app runs on Windows too.
import { useRef } from 'preact/hooks';
import type { Lang } from '../lib/i18n';

let uid = 0;

/** One flag per language, in a 3:2 box. Catalonia stands for Catalan; the Union Jack for English. */
export function Flag({ lang, width = 24 }: { lang: Lang; width?: number }) {
  const id = useRef(`fl${++uid}`).current;
  const body = (() => {
    switch (lang) {
      case 'es': return <><rect width="30" height="20" fill="#AA151B" /><rect y="5" width="30" height="10" fill="#F1BF00" /></>;
      case 'ca': return <><rect width="30" height="20" fill="#FCDD09" />{[1, 3, 5, 7].map((i) => <rect y={(20 / 9) * i} width="30" height={20 / 9} fill="#DA121A" />)}</>;
      case 'fr': return <><rect width="30" height="20" fill="#FFFFFF" /><rect width="10" height="20" fill="#0055A4" /><rect x="20" width="10" height="20" fill="#EF4135" /></>;
      case 'de': return <><rect width="30" height="20" fill="#DD0000" /><rect width="30" height="6.67" fill="#000000" /><rect y="13.33" width="30" height="6.67" fill="#FFCE00" /></>;
      case 'it': return <><rect width="30" height="20" fill="#FFFFFF" /><rect width="10" height="20" fill="#009246" /><rect x="20" width="10" height="20" fill="#CE2B37" /></>;
      case 'ro': return <><rect width="30" height="20" fill="#FCD116" /><rect width="10" height="20" fill="#002B7F" /><rect x="20" width="10" height="20" fill="#CE1126" /></>;
      default: return (
        <g transform="scale(0.5 0.6667)">
          <clipPath id={id}><path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z" /></clipPath>
          <rect width="60" height="30" fill="#012169" />
          <path d="M0,0 L60,30 M60,0 L0,30" stroke="#FFFFFF" stroke-width="6" />
          <path d="M0,0 L60,30 M60,0 L0,30" clip-path={`url(#${id})`} stroke="#C8102E" stroke-width="4" />
          <path d="M30,0 v30 M0,15 h60" stroke="#FFFFFF" stroke-width="10" />
          <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" stroke-width="6" />
        </g>
      );
    }
  })();
  return <svg class="flag" viewBox="0 0 30 20" width={width} height={(width * 2) / 3} aria-hidden="true" focusable="false">{body}</svg>;
}
