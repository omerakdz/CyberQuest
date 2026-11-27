"use client"

import { useEffect } from "react"

// Last line of defence when even the root layout fails. Deliberately has no
// dependencies, so it can always render.
export default function GlobalError({ error, retry, reset }: { error: unknown; retry?: () => void; reset?: () => void }) {
  const tryAgain = () => (retry ?? reset ?? (() => window.location.reload()))()
  useEffect(() => { console.error("[CyberQuest] Kritieke fout", error) }, [error])
  return (
    <html lang="nl">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#080d19", color: "#f4f8ff", fontFamily: "monospace", textAlign: "center" }}>
        <div style={{ padding: 24 }}>
          <div style={{ fontSize: 48 }}>🤖🔧</div>
          <h2>Oeps! Er ging iets mis.</h2>
          <p>Je opgeslagen voortgang is veilig.</p>
          <button onClick={tryAgain} style={{ padding: "12px 20px", marginRight: 8, cursor: "pointer" }}>Opnieuw proberen</button>
          <button onClick={() => window.location.reload()} style={{ padding: "12px 20px", cursor: "pointer" }}>Pagina herladen</button>
        </div>
      </body>
    </html>
  )
}
