// Browser storage that is separated per account. School computers are shared:
// without this, a second child logging in on the same browser would see (and
// overwrite) the progress of the previous child.
//
// Guests keep using the original keys, so existing local progress stays.

let scope: string | null = null
const listeners = new Set<() => void>()

export function setStorageScope(userId: string | null) {
  if (scope === userId) return
  scope = userId
  listeners.forEach((listener) => listener())
}

export function getStorageScope() {
  return scope
}

export function onStorageScopeChange(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Key for the current player: the plain key for guests, `key::<userId>` for accounts. */
export function scopedKey(base: string, userId: string | null = scope) {
  return userId ? `${base}::${userId}` : base
}

export function readJSON<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as unknown
    return (parsed ?? fallback) as T
  } catch {
    return fallback
  }
}

export function writeJSON(key: string, value: unknown) {
  if (typeof window === "undefined") return false
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    // Storage can be full or blocked (private mode); the game keeps working in memory.
    return false
  }
}

export function removeKey(key: string) {
  try { window.localStorage.removeItem(key) } catch { /* ignore */ }
}
