import { createBrowserClient } from "@supabase/ssr"
import { AppError, friendlyText } from "@/lib/errors"

let browserClient: ReturnType<typeof createBrowserClient> | undefined

/** Every request to Supabase gives up after this time instead of hanging forever. */
const REQUEST_TIMEOUT_MS = 12000

export function isSupabaseConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  )
}

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const outer = init?.signal
  if (outer) {
    if (outer.aborted) controller.abort()
    else outer.addEventListener("abort", () => controller.abort(), { once: true })
  }
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer))
}

type CookieOptions = { path?: string; domain?: string; sameSite?: string | boolean; secure?: boolean; maxAge?: number; expires?: Date }

// Laptops are shared in class, so the login must end when the browser closes.
// @supabase/ssr always gives its cookies a lifetime of 400 days; these cookie
// handlers drop that lifetime and write *session* cookies instead, which the
// browser deletes when it is closed. (Browsers that restore sessions keep them;
// the inactivity check in the account provider covers that case.)
const sessionCookies = {
  getAll() {
    if (typeof document === "undefined") return []
    return document.cookie
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf("=")
        const name = index === -1 ? part : part.slice(0, index)
        const raw = index === -1 ? "" : part.slice(index + 1)
        let value = raw
        try { value = decodeURIComponent(raw) } catch { /* keep raw value */ }
        return { name, value }
      })
  },
  setAll(cookies: { name: string; value: string; options?: CookieOptions }[]) {
    if (typeof document === "undefined") return
    for (const { name, value, options = {} } of cookies) {
      const remove = options.maxAge === 0 || value === ""
      let cookie = `${name}=${encodeURIComponent(value)}; Path=${options.path ?? "/"}`
      if (options.domain) cookie += `; Domain=${options.domain}`
      const sameSite = options.sameSite === true ? "Strict" : typeof options.sameSite === "string" ? options.sameSite : "Lax"
      cookie += `; SameSite=${sameSite}`
      if (options.secure || location.protocol === "https:") cookie += "; Secure"
      if (remove) cookie += "; Max-Age=0"
      document.cookie = cookie
    }
  },
}

// ---------------------------------------------------------------------------
// Automatic logout for shared laptops.
// While the site is open, every tab writes "I am still here" every 30 seconds.
// When the site is opened and nobody has been here for more than 3 minutes,
// the browser was closed (or the laptop was handed to someone else), so the
// stored login is removed before Supabase reads it.
const LAST_ACTIVE_KEY = "cyberquest-last-active"
export const LOGOUT_AFTER_CLOSED_MS = 3 * 60 * 1000
const ACTIVE_ROOM_KEY = "cyberquest-race-active-room"

export function markSiteActive() {
  try { localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now())) } catch { /* storage blocked */ }
}

function expireSessionIfSiteWasClosed() {
  if (typeof window === "undefined") return
  let lastActive = 0
  try { lastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY) ?? 0) } catch { /* storage blocked */ }
  if (!Number.isFinite(lastActive) || Date.now() - lastActive > LOGOUT_AFTER_CLOSED_MS) {
    for (const { name } of sessionCookies.getAll()) {
      if (name.startsWith("sb-")) sessionCookies.setAll([{ name, value: "", options: { path: "/", maxAge: 0 } }])
    }
    try { localStorage.removeItem(ACTIVE_ROOM_KEY) } catch { /* ignore */ }
  }
  markSiteActive()
}

export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) {
    throw new AppError("SUPABASE_NOT_CONFIGURED", friendlyText("SUPABASE_NOT_CONFIGURED"))
  }

  if (!browserClient) {
    expireSessionIfSiteWasClosed()
    browserClient = createBrowserClient(url, key, { global: { fetch: fetchWithTimeout }, cookies: sessionCookies })
  }
  return browserClient
}
