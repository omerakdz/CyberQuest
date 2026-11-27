import type { SupabaseClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/client"
import { AppError, userMessage, withTimeout } from "@/lib/errors"

export type RoomMode = "class" | "play"
export type RoomStatus = "waiting" | "running" | "finished" | "closed"

export type Room = {
  id: string
  code: string
  host_id: string
  host_name: string
  mode: RoomMode
  status: RoomStatus
  current_round: number
  started_at: string | null
  max_players: number
  finish_words: number
  finish_round: number | null
}

export type RoomPlayer = {
  room_id: string
  user_id: string
  name: string
  role: "host" | "player"
  is_playing: boolean
  ready: boolean
  score: number
  streak: number
  correct: number
  finished_at: string | null
  online?: boolean
}

export type RoomSnapshot = {
  room: Room
  players: RoomPlayer[]
}

export const RACE_WORDS = [
  "cyber",
  "pixel",
  "veiligheid",
  "toetsenbord",
  "internet",
  "kampioen",
  "precisie",
  "avontuur",
  "samenwerken",
  "doorzetten",
]

export const MAX_ROOM_PLAYERS = 30
export const ROUND_MS = 11300
export const TYPE_MS = 10000
export const TOTAL_ROUNDS = 20

export async function ensureRaceIdentity() {
  const client = createClient()
  const { data: sessionData, error: sessionError } = await withTimeout(client.auth.getSession(), 8000, "getSession")
  if (sessionError) throw sessionError
  if (sessionData.session) return { client, userId: sessionData.session.user.id }

  // Players without an account join as a guest. Note: Supabase limits guest
  // sign-ins per IP address (default 30 per hour) - see supabase/README.md.
  const { data, error } = await withTimeout(client.auth.signInAnonymously(), 12000, "signInAnonymously")
  if (error) throw error
  if (!data.user) throw new AppError("AUTHENTICATION_REQUIRED", "Er kon geen spelersidentiteit gemaakt worden.")
  return { client, userId: data.user.id }
}

export async function createRaceRoom(client: SupabaseClient, name: string, mode: RoomMode) {
  const { data, error } = await withTimeout(client.rpc("create_race_room", { p_name: name, p_mode: mode }), 12000, "create_race_room")
  if (error) throw error
  if (typeof data !== "string") throw new AppError("SERVER", "De server heeft geen room teruggegeven.", "server")
  return data
}

export async function joinRaceRoom(client: SupabaseClient, code: string, name: string) {
  const { data, error } = await withTimeout(client.rpc("join_race_room", { p_code: code, p_name: name }), 12000, "join_race_room")
  if (error) throw error
  if (typeof data !== "string") throw new AppError("SERVER", "De server heeft geen room teruggegeven.", "server")
  return data
}

export type RoomStateResult =
  | { unchanged: true; version: string; serverNow: number }
  | { unchanged: false; version: string; serverNow: number; snapshot: RoomSnapshot }

/** One request that returns the room, all players and the server time. */
export async function fetchRoomState(client: SupabaseClient, roomId: string, known: string | null): Promise<RoomStateResult> {
  const { data, error } = await withTimeout(
    client.rpc("get_race_room_state", { p_room_id: roomId, p_known: known }),
    8000,
    "get_race_room_state",
  )
  if (error) throw error
  const body = data as { unchanged?: boolean; version?: string; server_now?: string; room?: Room; players?: RoomPlayer[] } | null
  if (!body || typeof body.version !== "string") throw new AppError("SERVER", "Onverwacht antwoord van de server.", "server")
  const serverNow = Date.parse(String(body.server_now))
  if (body.unchanged) return { unchanged: true, version: body.version, serverNow }
  if (!body.room || !Array.isArray(body.players)) throw new AppError("SERVER", "Onverwacht antwoord van de server.", "server")
  return { unchanged: false, version: body.version, serverNow, snapshot: { room: body.room, players: body.players } }
}

// Remembers the room this browser is in, so a refresh or a lost connection can
// bring the player straight back into the same race.
const ACTIVE_ROOM_KEY = "cyberquest-race-active-room"
export type ActiveRoom = { roomId: string; code: string; userId: string; savedAt: number }

export function saveActiveRoom(room: Omit<ActiveRoom, "savedAt">) {
  try { localStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ ...room, savedAt: Date.now() })) } catch { /* ignore */ }
}

export function readActiveRoom(): ActiveRoom | null {
  try {
    const raw = localStorage.getItem(ACTIVE_ROOM_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as ActiveRoom
    if (!value?.roomId || !value.userId || Date.now() - value.savedAt > 3 * 60 * 60 * 1000) return null
    return value
  } catch {
    return null
  }
}

export function clearActiveRoom() {
  try { localStorage.removeItem(ACTIVE_ROOM_KEY) } catch { /* ignore */ }
}

// Finishers first (by finish time), then everyone else by score.
export function finishingOrder(players: RoomPlayer[]) {
  return players
    .filter((player) => player.is_playing)
    .sort((a, b) => {
      if (a.finished_at && b.finished_at) return Date.parse(a.finished_at) - Date.parse(b.finished_at)
      if (a.finished_at) return -1
      if (b.finished_at) return 1
      return b.correct - a.correct || b.score - a.score || a.name.localeCompare(b.name)
    })
}

/** Kept for existing callers; all messages now come from the central error module. */
export function roomErrorMessage(error: unknown) {
  return userMessage(error)
}
