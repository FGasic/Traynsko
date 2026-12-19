/**
 * A guard around a screen: if something in it fails while drawing, only that screen shows a notice (with «Reintentar»)
 * instead of the whole app going blank. The error goes to the console for whoever is looking into it.
 */
import { Component, type ComponentChildren } from 'preact';
import { tr } from '../lib/i18n';

interface Props { name: string; children: ComponentChildren }
interface State { error: Error | null }

export class Guard extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown) {
    console.error(`[Traynsko] ${this.props.name}:`, error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <section class="panel guard" role="alert">
        <span class="eyebrow">{tr('Algo falló')}</span>
        <h2>{tr('No se pudo mostrar {0}', this.props.name)}</h2>
        <p class="help">{tr('Reintentar suele bastar. Si vuelve a pasar, recarga la app; tus repertorios y tu progreso están en tu cuenta.')}</p>
        <div class="row-actions">
          <button type="button" class="btn primary" onClick={() => this.setState({ error: null })}>{tr('Reintentar')}</button>
          <button type="button" class="btn ghost" onClick={() => location.reload()}>{tr('Recargar la app')}</button>
        </div>
      </section>
    );
  }
}
