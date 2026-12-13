import { Component, type ReactNode } from 'react';

type State = { failed: boolean };
type Props = { children: ReactNode; onError?: (error: unknown) => void };

/**
 * Catches a failed load (model, transcoder, WebGL context) and explains it instead of leaving an empty stage. Given
 * `onError`, it tells that instead and shows nothing: the drive world's boundary, which goes back to the garage.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.onError) return null;
    return (
      <div className="fallback" role="alert">
        <p>Couldn’t load the garage. Check your connection and try again.</p>
        <p>
          <button type="button" className="hud-button" onClick={() => location.reload()}>Try again</button>
        </p>
        <p><a href="../">Back to indivar.xyz</a></p>
      </div>
    );
  }
}
