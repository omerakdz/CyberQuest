// Progress for every game: shown instantly from the browser, stored permanently
// in Supabase for players with an account.
//
// Reliability rules:
// * A result first goes into an "outbox" in localStorage (per account), and is
//   only removed after the server confirmed it. Closing the tab, a refresh or a
//   network error therefore never loses a result; it is sent on the next try.
// * Every result has a unique id. The server ignores an id it already stored,
//   so retries can never count a result twice.
// * XP is calculated by the server; the browser only shows an estimate until
//   the server answers.

import { createClient, isSupabaseConfigured } from "@/lib/supabase/client"
import { errorCode, isRetryable, logError, withTimeout } from "@/lib/errors"
import { readJSON, scopedKey, writeJSON } from "@/lib/storage"
import { DETECTIVE_GAMES, DETECTIVE_IDS, STORAGE_KEY as DETECTIVE_KEY } from "@/lib/detective"
import { FACT_GAMES, FACT_IDS, STORAGE_KEY as FACT_KEY } from "@/lib/fact"
import { FOOTPRINT_GAMES, FOOTPRINT_IDS, STORAGE_KEY as FOOTPRINT_KEY } from "@/lib/footprint"
import { LAB_GAMES, LAB_IDS, STORAGE_KEY as LAB_KEY } from "@/lib/lab"
import { ADVENTURE_STORAGE_KEY, type AdventureProgress, type Medal } from "@/lib/typing-adventure"

export type ResultValue = number | string | boolean
export type GameResult = Record<string, ResultValue>

export type LocalStats = { xp: number; streak: number; best: number; words: number }
export const STATS_KEY = "keyquest-stats"
const OUTBOX_KEY = "cyberquest-outbox-v1"

export type ServerStat = {
  game_id: string
  plays: number
  wins: number
  losses: number
  best_score: number
  total_score: number
  best_wpm: number
  best_wave: number
  best_place: number | null
  last_played_at: string | null
}
export type ServerLevel = { game_id: string; level: number; stars: number; medal: Medal | null; best_time: number | null; best_accuracy: number | null }
export type ServerProgress = {
  profile: {
    username: string
    avatar: string
    xp: number
    level: number
    words_typed: number
    streak_days: number
    best_streak_days: number
    created_at: string
    guest_imported: boolean
  }
  stats: ServerStat[]
  levels: ServerLevel[]
  achievements: { id: string; unlocked_at: string }[]
  recent: { game_id: string; won: boolean | null; xp: number; result: GameResult; created_at: string }[]
}

type QueuedResult = { id: string; gameId: string; result: GameResult; createdAt: number; estimatedXp: number }

export type ProgressEvent =
  | { type: "stats"; stats: LocalStats }
  | { type: "achievements"; ids: string[] }
  | { type: "sync"; pending: number; failing: boolean }
  | { type: "server"; progress: ServerProgress }

// ------------------------------------------------------------------ state ---

let accountId: string | null = null
let flushing = false
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryDelay = 2000
let failing = false
let lastServer: ServerProgress | null = null
const listeners = new Set<(event: ProgressEvent) => void>()

export function subscribeProgress(listener: (event: ProgressEvent) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function emit(event: ProgressEvent) {
  listeners.forEach((listener) => {
    try { listener(event) } catch (error) { logError("progress listener", error) }
  })
}

export function emptyStats(): LocalStats {
  return { xp: 0, streak: 0, best: 0, words: 0 }
}

export function readStats(userId: string | null = accountId): LocalStats {
  const raw = readJSON<Partial<LocalStats>>(scopedKey(STATS_KEY, userId), {})
  const clean = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)
  return { xp: clean(raw.xp), streak: clean(raw.streak), best: clean(raw.best), words: clean(raw.words) }
}

function writeStats(stats: LocalStats) {
  writeJSON(scopedKey(STATS_KEY, accountId), stats)
  emit({ type: "stats", stats })
}

function readOutbox(userId: string | null = accountId): QueuedResult[] {
  if (!userId) return []
  const list = readJSON<QueuedResult[]>(scopedKey(OUTBOX_KEY, userId), [])
  return Array.isArray(list) ? list.filter((item) => item && typeof item.id === "string" && typeof item.gameId === "string") : []
}

function writeOutbox(list: QueuedResult[], userId: string | null = accountId) {
  if (!userId) return
  writeJSON(scopedKey(OUTBOX_KEY, userId), list)
}

export function pendingResults() {
  return readOutbox().length
}

export function lastServerProgress() {
  return lastServer
}

function newId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  // Fallback for very old browsers: RFC 4122 version 4 from Math.random.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16)
  })
}

// -------------------------------------------------------------- XP rules ---
// Same formulas as record_game_result in the database (used for guests and as
// an instant estimate; for accounts the server's number always wins).

export function levelForXp(xp: number) {
  return Math.max(1, Math.floor((1 + Math.sqrt(1 + (8 * Math.max(0, xp)) / 100)) / 2))
}

export function xpForLevel(level: number) {
  return 50 * level * (level - 1)
}

function estimateXp(gameId: string, result: GameResult, improved: boolean) {
  const n = (key: string) => (typeof result[key] === "number" ? (result[key] as number) : 0)
  if (gameId.includes(":")) return improved ? 50 + 25 * n("stars") : 10
  if (gameId === "adventure") {
    if (!improved) return 10
    return result.medal === "gold" ? 100 : result.medal === "silver" ? 70 : 45
  }
  if (gameId === "race-solo") return 20 + n("correct") * 5 + (n("place") === 1 ? 50 : 0)
  if (gameId === "practice") return Math.min(150, 10 + n("correct") * 2)
  if (gameId === "monsters") return Math.min(400, 10 + n("wave") * 15 + n("killed"))
  return 0
}

function wordsFor(gameId: string, result: GameResult) {
  const n = (key: string) => (typeof result[key] === "number" ? (result[key] as number) : 0)
  if (gameId === "adventure") return Math.max(1, Math.round(n("chars") / 5))
  if (gameId === "race-solo" || gameId === "practice") return n("correct")
  if (gameId === "monsters") return n("killed")
  return 0
}

function wpmFor(gameId: string, result: GameResult) {
  const n = (key: string) => (typeof result[key] === "number" ? (result[key] as number) : 0)
  if (gameId === "practice" || gameId === "monsters") return n("wpm")
  if (gameId === "adventure" && n("time") > 0) return Math.min(250, Math.round(n("chars") / 5 / (n("time") / 60)))
  return 0
}

// ------------------------------------------------------- public: results ---

/**
 * Stores a finished game. Returns the (estimated) XP so the game can show it.
 * Never throws: storage or network problems are handled here.
 */
export function reportResult(gameId: string, result: GameResult, improved = true): number {
  try {
    const xp = estimateXp(gameId, result, improved)
    const stats = readStats()
    writeStats({
      xp: stats.xp + xp,
      streak: Math.max(stats.streak, 1),
      best: Math.max(stats.best, wpmFor(gameId, result)),
      words: stats.words + wordsFor(gameId, result),
    })
    if (accountId) {
      const outbox = readOutbox()
      outbox.push({ id: newId(), gameId, result, createdAt: Date.now(), estimatedXp: xp })
      // Keep the queue bounded even if the server stays unreachable for weeks.
      writeOutbox(outbox.slice(-300))
      emit({ type: "sync", pending: outbox.length, failing })
      void flushResults()
    }
    return xp
  } catch (error) {
    logError("reportResult", error, { gameId })
    return 0
  }
}

/** Sends queued results one by one. Safe to call often; only one run at a time. */
export async function flushResults(): Promise<void> {
  if (flushing || !accountId || !isSupabaseConfigured()) return
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    scheduleRetry()
    return
  }
  flushing = true
  const owner = accountId
  try {
    const client = createClient()
    while (accountId === owner) {
      const queue = readOutbox(owner)
      const next = queue[0]
      if (!next) break
      try {
        const { data, error } = await withTimeout(
          client.rpc("record_game_result", { p_event_id: next.id, p_game_id: next.gameId, p_result: next.result }),
          15000,
          "record_game_result",
        )
        if (error) throw error
        removeFromOutbox(owner, next.id)
        const response = (data ?? {}) as { xp?: number; achievements?: string[] }
        if (accountId === owner && typeof response.xp === "number") {
          const pendingXp = readOutbox(owner).reduce((sum, item) => sum + (item.estimatedXp || 0), 0)
          const stats = readStats(owner)
          writeStats({ ...stats, xp: response.xp + pendingXp })
        }
        if (Array.isArray(response.achievements) && response.achievements.length) {
          emit({ type: "achievements", ids: response.achievements })
        }
        failing = false
        retryDelay = 2000
      } catch (error) {
        if (isRetryable(error) || errorCode(error) === "AUTHENTICATION_REQUIRED") {
          logError("Resultaat later opnieuw versturen", error, { gameId: next.gameId })
          failing = true
          scheduleRetry()
          break
        }
        // The server refused this result for good (e.g. impossible values). Keeping
        // it would block every later result, so it is dropped after logging.
        logError("Resultaat geweigerd door server", error, { gameId: next.gameId, result: next.result })
        removeFromOutbox(owner, next.id)
      }
    }
  } catch (error) {
    logError("flushResults", error)
    failing = true
    scheduleRetry()
  } finally {
    flushing = false
    emit({ type: "sync", pending: readOutbox(owner).length, failing })
  }
}

function removeFromOutbox(userId: string, id: string) {
  writeOutbox(readOutbox(userId).filter((item) => item.id !== id), userId)
}

function scheduleRetry() {
  if (retryTimer) return
  const delay = retryDelay
  retryDelay = Math.min(retryDelay * 2, 60000)
  retryTimer = setTimeout(() => {
    retryTimer = null
    void flushResults()
  }, delay)
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => { retryDelay = 2000; void flushResults() })
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void flushResults() })
}

// ---------------------------------------------------- account switching ---

/** Called by the account provider whenever the logged-in player changes. */
export function setProgressAccount(userId: string | null) {
  accountId = userId
  lastServer = null
  failing = false
  retryDelay = 2000
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
  emit({ type: "stats", stats: readStats() })
  if (userId) void flushResults()
}

// --------------------------------------------------------- server → local ---

type LevelFamily = {
  prefix: string
  key: string
  ids: readonly string[]
  count: (id: string) => number
}

const LEVEL_FAMILIES: LevelFamily[] = [
  { prefix: "detective", key: DETECTIVE_KEY, ids: DETECTIVE_IDS, count: (id) => DETECTIVE_GAMES[id as keyof typeof DETECTIVE_GAMES].levels.length },
  { prefix: "fact", key: FACT_KEY, ids: FACT_IDS, count: (id) => FACT_GAMES[id as keyof typeof FACT_GAMES].levels.length },
  { prefix: "footprint", key: FOOTPRINT_KEY, ids: FOOTPRINT_IDS, count: (id) => FOOTPRINT_GAMES[id as keyof typeof FOOTPRINT_GAMES].levels.length },
  { prefix: "lab", key: LAB_KEY, ids: LAB_IDS, count: (id) => LAB_GAMES[id as keyof typeof LAB_GAMES].levels.length },
]

type StarStore = Record<string, { unlocked: number; stars: Record<string, number> }>

/** Loads the player's permanent progress and copies it into the games' local stores. */
export async function loadServerProgress(): Promise<ServerProgress> {
  const owner = accountId
  if (!owner) throw new Error("ACCOUNT_REQUIRED")
  const client = createClient()
  const { data, error } = await withTimeout(client.rpc("get_my_progress"), 15000, "get_my_progress")
  if (error) throw error
  const progress = data as ServerProgress
  if (!progress || !progress.profile) throw new Error("ACCOUNT_REQUIRED")
  if (accountId !== owner) return progress // player switched account meanwhile
  hydrate(owner, progress)
  lastServer = progress
  emit({ type: "server", progress })
  return progress
}

function hydrate(userId: string, progress: ServerProgress) {
  const levels = Array.isArray(progress.levels) ? progress.levels : []

  for (const family of LEVEL_FAMILIES) {
    const local = readJSON<StarStore>(scopedKey(family.key, userId), {})
    const next: StarStore = {}
    for (const id of family.ids) {
      const count = family.count(id)
      const mine = local[id] && typeof local[id].unlocked === "number" && local[id].stars ? local[id] : { unlocked: 1, stars: {} }
      const stars: Record<string, number> = { ...mine.stars }
      let unlocked = Math.max(1, mine.unlocked)
      for (const row of levels) {
        if (row.game_id !== `${family.prefix}:${id}`) continue
        stars[String(row.level)] = Math.max(stars[String(row.level)] ?? 0, row.stars)
        unlocked = Math.max(unlocked, Math.min(count, row.level + 1))
      }
      next[id] = { unlocked, stars }
    }
    writeJSON(scopedKey(family.key, userId), next)
  }

  const rank: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 }
  const adventure = readJSON<AdventureProgress>(scopedKey(ADVENTURE_STORAGE_KEY, userId), { unlocked: 1, results: {} })
  const results = { ...(adventure.results ?? {}) }
  let unlocked = Math.max(1, adventure.unlocked || 1)
  for (const row of levels) {
    if (row.game_id !== "adventure" || !row.medal) continue
    const key = String(row.level)
    const mine = results[key]
    const time = row.best_time ?? mine?.time ?? 0
    if (!mine || rank[row.medal] > rank[mine.medal] || time < mine.time) {
      results[key] = { time: Number(time), accuracy: row.best_accuracy ?? mine?.accuracy ?? 100, medal: mine && rank[mine.medal] > rank[row.medal] ? mine.medal : row.medal }
    }
    unlocked = Math.max(unlocked, row.level + 1)
  }
  writeJSON(scopedKey(ADVENTURE_STORAGE_KEY, userId), { unlocked, results })

  const stats = Array.isArray(progress.stats) ? progress.stats : []
  const pendingXp = readOutbox(userId).reduce((sum, item) => sum + (item.estimatedXp || 0), 0)
  const local: LocalStats = {
    xp: progress.profile.xp + pendingXp,
    streak: progress.profile.streak_days,
    best: stats.reduce((best, row) => Math.max(best, row.best_wpm || 0), 0),
    words: progress.profile.words_typed,
  }
  writeJSON(scopedKey(STATS_KEY, userId), local)
  emit({ type: "stats", stats: local })
}

// ---------------------------------------------------------- guest import ---

/** Level progress that was made as a guest on this device (plain, unscoped keys). */
export function collectGuestLevels() {
  const rows: Record<string, ResultValue>[] = []
  for (const family of LEVEL_FAMILIES) {
    const local = readJSON<StarStore>(family.key, {})
    for (const id of family.ids) {
      const stars = local[id]?.stars ?? {}
      for (const [level, value] of Object.entries(stars)) {
        const n = Number(level)
        if (Number.isInteger(n) && n >= 1 && typeof value === "number") rows.push({ game_id: `${family.prefix}:${id}`, level: n, stars: Math.max(0, Math.min(3, Math.round(value))) })
      }
    }
  }
  const adventure = readJSON<AdventureProgress>(ADVENTURE_STORAGE_KEY, { unlocked: 1, results: {} })
  for (const [level, result] of Object.entries(adventure.results ?? {})) {
    const n = Number(level)
    if (Number.isInteger(n) && n >= 1 && result && typeof result.time === "number") {
      rows.push({ game_id: "adventure", level: n, medal: result.medal, time: Math.max(1, Math.round(result.time * 100) / 100) })
    }
  }
  return rows.slice(0, 400)
}

export async function importGuestProgress() {
  const rows = collectGuestLevels()
  if (!rows.length) return { imported: 0, xp_awarded: 0 }
  const client = createClient()
  const { data, error } = await withTimeout(client.rpc("import_guest_progress", { p_levels: rows }), 15000, "import_guest_progress")
  if (error) throw error
  return data as { imported: number; xp_awarded: number }
}
