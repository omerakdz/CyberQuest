"use client"

import { useEffect } from "react"
import { CrashScreen } from "@/components/error-boundary"
import { logError } from "@/lib/errors"

// Next.js 16 passes `retry` (re-fetch and re-render); `reset` is kept as a fallback.
export default function RouteError({ error, retry, reset }: { error: unknown; retry?: () => void; reset?: () => void }) {
  useEffect(() => { logError("Paginafout", error) }, [error])
  return <CrashScreen onRetry={() => (retry ?? reset ?? (() => window.location.reload()))()} />
}
