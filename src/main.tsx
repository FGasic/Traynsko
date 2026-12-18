import { render } from 'preact';
import { App } from './ui/App';
import { Guard } from './ui/Guard';

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements { piece: { class?: string; style?: Record<string, string> } }
  }
}

render(<Guard name="Traynsko"><App /></Guard>, document.getElementById('root')!);
