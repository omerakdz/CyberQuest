"use client"

import { Component, type ErrorInfo, type ReactNode } from "react"
import { logError } from "@/lib/errors"

type Props = { children: ReactNode; onReset?: () => void; label?: string }
type State = { failed: boolean }

/**
 * Catches a crash inside one screen or game so the rest of CyberQuest keeps
 * working. The child sees a friendly message and a button to try again.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logError(`Scherm "${this.props.label ?? "onbekend"}" is gecrasht`, error, { componentStack: info.componentStack })
  }

  reset = () => {
    this.setState({ failed: false })
    this.props.onReset?.()
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <CrashScreen onRetry={this.reset} />
  }
}

export function CrashScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="cq-crash" role="alert">
      <div className="cq-crash-card">
        <div className="cq-crash-icon" aria-hidden="true">🤖🔧</div>
        <h2>Oeps! Er ging iets <span>mis</span></h2>
        <p>Geen zorgen: je opgeslagen voortgang is veilig. Probeer het nog een keer.</p>
        <div className="cq-crash-actions">
          <button className="arcade-button primary" onClick={onRetry}>OPNIEUW PROBEREN</button>
          <button className="arcade-button" onClick={() => window.location.reload()}>PAGINA HERLADEN</button>
        </div>
      </div>
    </main>
  )
}
