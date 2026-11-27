"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js"
import { createClient, isSupabaseConfigured, markSiteActive } from "@/lib/supabase/client"
import { loginAccount, logoutAccount, registerAccount } from "@/lib/account"
import { errorCode, logError, userMessage, withTimeout } from "@/lib/errors"
import { setStorageScope } from "@/lib/storage"
import { importGuestProgress, loadServerProgress, setProgressAccount, subscribeProgress, type ServerProgress } from "@/lib/progress"

export type AccountStatus = "loading" | "guest" | "user"

type AccountState = {
  status: AccountStatus
  userId: string | null
  username: string | null
  avatar: string
  progress: ServerProgress | null
  /** Set when the account works but its progress could not be loaded. */
  progressError: string
  configured: boolean
}

type AccountApi = AccountState & {
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string, importGuest: boolean) => Promise<{ imported: number }>
  logout: () => Promise<void>
  refreshProgress: () => Promise<void>
  setAvatar: (avatar: string) => Promise<void>
}

const AccountContext = createContext<AccountApi | null>(null)

function accountUser(user: User | null | undefined) {
  if (!user || user.is_anonymous) return null
  return user
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured()
  const [state, setState] = useState<AccountState>({
    status: configured ? "loading" : "guest",
    userId: null,
    username: null,
    avatar: "robot",
    progress: null,
    progressError: "",
    configured,
  })
  const currentUser = useRef<string | null>(null)

  const loadProgress = useCallback(async (userId: string) => {
    try {
      const progress = await loadServerProgress()
      if (currentUser.current !== userId) return
      setState((old) => ({ ...old, progress, progressError: "", username: progress.profile.username, avatar: progress.profile.avatar }))
    } catch (error) {
      if (currentUser.current !== userId) return
      logError("Voortgang laden", error)
      setState((old) => ({ ...old, progressError: userMessage(error, "Je voortgang kon niet geladen worden. We proberen het later opnieuw.") }))
    }
  }, [])

  /** Switches storage, outbox and state to the given user (or to guest). */
  const applyUser = useCallback((user: User | null) => {
    const real = accountUser(user)
    const id = real?.id ?? null
    if (currentUser.current === id && id !== null) return
    currentUser.current = id
    // Storage must switch before any game reads its progress.
    setStorageScope(id)
    setProgressAccount(id)
    if (!real) {
      setState((old) => ({ ...old, status: "guest", userId: null, username: null, avatar: "robot", progress: null, progressError: "" }))
      return
    }
    const metaName = typeof real.user_metadata?.username === "string" ? real.user_metadata.username : null
    setState((old) => ({ ...old, status: "user", userId: real.id, username: metaName, progress: null, progressError: "" }))
    void loadProgress(real.id)
  }, [loadProgress])

  useEffect(() => {
    if (!configured) {
      setStorageScope(null)
      setProgressAccount(null)
      return
    }
    let active = true
    const client = createClient()
    // Reading the session is local and fast; the timeout guards against a hanging token refresh.
    withTimeout(client.auth.getSession(), 6000, "getSession")
      .then(({ data }) => { if (active) applyUser(data.session?.user ?? null) })
      .catch((error) => {
        logError("Sessie controleren", error)
        if (active) applyUser(null)
      })
    const { data } = client.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      if (!active) return
      if (event === "SIGNED_OUT") applyUser(null)
      else if (event === "SIGNED_IN" || event === "USER_UPDATED" || event === "INITIAL_SESSION") applyUser(session?.user ?? null)
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [applyUser, configured])

  // "Still here" signal for the automatic logout on shared laptops (see lib/supabase/client.ts).
  useEffect(() => {
    if (!configured) return
    markSiteActive()
    const timer = setInterval(markSiteActive, 30000)
    const onHide = () => markSiteActive()
    window.addEventListener("pagehide", onHide)
    document.addEventListener("visibilitychange", onHide)
    return () => {
      clearInterval(timer)
      window.removeEventListener("pagehide", onHide)
      document.removeEventListener("visibilitychange", onHide)
    }
  }, [configured])

  // Keep the profile page up to date after results were stored.
  useEffect(() => subscribeProgress((event) => {
    if (event.type === "server") setState((old) => ({ ...old, progress: event.progress }))
  }), [])

  const login = useCallback(async (username: string, password: string) => {
    const user = await loginAccount(username, password)
    applyUser(user)
  }, [applyUser])

  const register = useCallback(async (username: string, password: string, importGuest: boolean) => {
    const user = await registerAccount(username, password)
    applyUser(user ?? null)
    let imported = 0
    if (importGuest) {
      try {
        imported = (await importGuestProgress()).imported
        if (user) await loadProgress(user.id)
      } catch (error) {
        // The account works; only the import failed. Never block the child for this.
        if (errorCode(error) !== "ALREADY_IMPORTED") logError("Gastvoortgang overzetten", error)
      }
    }
    return { imported }
  }, [applyUser, loadProgress])

  const logout = useCallback(async () => {
    try {
      await logoutAccount()
    } catch (error) {
      // Even if the server is unreachable, the local session is cleared.
      logError("Uitloggen", error)
    }
    try { localStorage.removeItem("cyberquest-race-active-room") } catch { /* ignore */ }
    applyUser(null)
  }, [applyUser])

  const refreshProgress = useCallback(async () => {
    if (currentUser.current) await loadProgress(currentUser.current)
  }, [loadProgress])

  const setAvatar = useCallback(async (avatar: string) => {
    const previous = state.avatar
    setState((old) => ({ ...old, avatar }))
    try {
      const { error } = await withTimeout(createClient().rpc("update_my_avatar", { p_avatar: avatar }), 10000, "avatar")
      if (error) throw error
    } catch (error) {
      setState((old) => ({ ...old, avatar: previous }))
      throw error
    }
  }, [state.avatar])

  const value = useMemo<AccountApi>(() => ({ ...state, login, register, logout, refreshProgress, setAvatar }), [state, login, register, logout, refreshProgress, setAvatar])
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
}

export function useAccount() {
  const context = useContext(AccountContext)
  if (!context) throw new Error("useAccount must be used inside AccountProvider")
  return context
}
