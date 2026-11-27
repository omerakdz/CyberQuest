"use client"

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowLeft,
  Check,
  Clipboard,
  Crown,
  Flame,
  Gamepad2,
  Keyboard,
  Lightbulb,
  LoaderCircle,
  LogOut,
  Play,
  Radio,
  RefreshCw,
  Shield,
  Sparkles,
  Trophy,
  UserMinus,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react"
import {
  clearActiveRoom,
  createRaceRoom,
  ensureRaceIdentity,
  fetchRoomState,
  finishingOrder,
  joinRaceRoom,
  MAX_ROOM_PLAYERS,
  RACE_WORDS,
  readActiveRoom,
  ROUND_MS,
  saveActiveRoom,
  TOTAL_ROUNDS,
  TYPE_MS,
  type RoomPlayer,
  type RoomSnapshot,
} from "@/lib/race-rooms"
import { RaceTrack } from "@/components/race-track"
import { RaceMusicToggle } from "@/components/music-toggle"
import { useAccount } from "@/components/account-provider"
import { tipForRound } from "@/lib/typing-tips"
import { playCorrectSound, playErrorSound, playPopupSound, setMusicTrack } from "@/lib/race-audio"
import { errorCode, logError, userMessage, withTimeout } from "@/lib/errors"
import type { TrackState } from "@/game/race/race-scene"
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client"

type Props = {
  playerName: string
  onBack: () => void
  onSolo: () => void
}

/** Accepts "4821", "cq4821", "CQ 4821" and "CQ-4821". */
export function normalizeRoomCode(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 4)
  return digits.length === 4 ? `CQ-${digits}` : value.trim().toUpperCase()
}

const NO_AUTOCORRECT = { autoComplete: "off", autoCorrect: "off", autoCapitalize: "none", spellCheck: false } as const

export function RaceRushRooms({ playerName, onBack, onSolo }: Props) {
  const account = useAccount()
  const [view, setView] = useState<"home" | "create" | "join" | "room" | "resuming">("resuming")
  const [name, setName] = useState(playerName)
  const [code, setCode] = useState("")
  const [roomId, setRoomId] = useState("")
  const [userId, setUserId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const configured = isSupabaseConfigured()
  const busyRef = useRef(false)

  useEffect(() => {
    if (account.username) setName((current) => (current === playerName || !current.trim() ? account.username ?? current : current))
  }, [account.username, playerName])

  // After a refresh, a closed tab or a lost connection: go straight back into the room.
  useEffect(() => {
    let active = true
    const saved = configured ? readActiveRoom() : null
    if (!saved) { setView("home"); return }
    void (async () => {
      try {
        const { data } = await withTimeout(createClient().auth.getSession(), 6000, "getSession")
        if (!active) return
        if (data.session?.user.id === saved.userId) {
          setRoomId(saved.roomId)
          setUserId(saved.userId)
          setView("room")
          return
        }
        clearActiveRoom()
      } catch (reason) {
        logError("Room hervatten", reason)
      }
      if (active) setView("home")
    })()
    return () => { active = false }
  }, [configured])

  const enterRoom = async (action: (client: Awaited<ReturnType<typeof ensureRaceIdentity>>["client"]) => Promise<string>) => {
    if (busyRef.current) return
    const cleanName = name.trim()
    if (!cleanName) { setError("Vul eerst je spelersnaam in."); return }
    busyRef.current = true
    setBusy(true)
    setError("")
    try {
      const identity = await ensureRaceIdentity()
      const id = await action(identity.client)
      setRoomId(id)
      setUserId(identity.userId)
      setView("room")
    } catch (reason) {
      logError("Room openen", reason)
      setError(userMessage(reason))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const createRoom = (mode: "class" | "play") => enterRoom((client) => createRaceRoom(client, name.trim(), mode))
  const joinRoom = () => {
    const normalized = normalizeRoomCode(code)
    if (!/^CQ-\d{4}$/.test(normalized)) { setError("Een roomcode ziet eruit als CQ-1234."); return }
    setCode(normalized)
    return enterRoom((client) => joinRaceRoom(client, normalized, name.trim()))
  }

  if (view === "room") {
    return (
      <RoomSession
        key={roomId}
        roomId={roomId}
        userId={userId}
        onExit={() => {
          clearActiveRoom()
          setRoomId("")
          setView("home")
        }}
      />
    )
  }

  if (view === "resuming") {
    return <main className="race-arena race-room-shell"><div className="race-room-loading"><LoaderCircle className="spin" /> TERUG NAAR JE ROOM...</div></main>
  }

  return (
    <main className="race-arena race-room-shell">
      <button className="corner-back" onClick={view === "home" ? onBack : () => { setError(""); setView("home") }}>
        <ArrowLeft /> {view === "home" ? "TYPE BATTLE" : "TERUG"}
      </button>
      <div className="race-room-heading">
        <div className="season"><Keyboard /> TYPE BATTLE · RACE RUSH</div>
        <h2>{view === "home" ? <>RACE <span>RUSH</span></> : view === "create" ? <>CREATE <span>ROOM</span></> : <>JOIN <span>ROOM</span></>}</h2>
        <p>{view === "home" ? `Speel alleen, of race met maximaal ${MAX_ROOM_PLAYERS} spelers tegelijk.` : "Maak verbinding met je Race Rush-team."}</p>
      </div>

      {!configured && (
        <div className="race-setup-alert" role="status">
          <Shield />
          <div>
            <strong>Online rooms zijn nog niet ingesteld</strong>
            <span>Solo spelen werkt gewoon. Vraag de beheerder om Supabase in te stellen voor online races.</span>
          </div>
        </div>
      )}

      {view === "home" && (
        <section className="race-room-actions">
          <button className="race-room-action" disabled={!configured} onClick={() => { setError(""); setView("create") }}>
            <span className="room-action-icon"><Users /></span>
            <strong>CREATE ROOM</strong>
            <small>Start een room voor maximaal {MAX_ROOM_PLAYERS} spelers en kies of je meespeelt.</small>
            <b>NEW ROOM <Play /></b>
          </button>
          <button className="race-room-action" disabled={!configured} onClick={() => { setError(""); setView("join") }}>
            <span className="room-action-icon join"><Radio /></span>
            <strong>JOIN ROOM</strong>
            <small>Voer een roomcode in om naar de lobby te gaan.</small>
            <b>ENTER CODE <Play /></b>
          </button>
          <button className="race-room-action solo" onClick={onSolo}>
            <span className="room-action-icon solo-icon"><Gamepad2 /></span>
            <strong>SOLO RACE</strong>
            <small>Speel direct Race Rush tegen bots.</small>
            <b>PLAY SOLO <Zap /></b>
          </button>
        </section>
      )}

      {view === "create" && (
        <section className="race-room-form">
          <label className="race-room-label">
            JOUW SPELERSNAAM
            <input maxLength={24} value={name} onChange={(event) => setName(event.target.value)} placeholder="Bijvoorbeeld Nova" {...NO_AUTOCORRECT} />
          </label>
          <div className="race-mode-prompt">
            <span>HOE WIL JE DE ROOM-EIGENAAR ZIJN?</span>
            <p>Deze keuze bepaalt of jij tijdens de wedstrijd meespeelt.</p>
          </div>
          <div className="race-mode-options">
            <button disabled={busy || !configured || !name.trim()} onClick={() => void createRoom("class")}>
              <span><Shield /></span>
              <strong>KLASMODUS</strong>
              <small>Ik begeleid, maar speel niet mee. Tot {MAX_ROOM_PLAYERS} leerlingen racen tegen elkaar.</small>
              <b>{busy ? <LoaderCircle className="spin" /> : "CREATE AS HOST"}</b>
            </button>
            <button disabled={busy || !configured || !name.trim()} onClick={() => void createRoom("play")}>
              <span><Gamepad2 /></span>
              <strong>SPEELMODUS</strong>
              <small>Ik speel alle rondes mee en kan zelf de race winnen.</small>
              <b>{busy ? <LoaderCircle className="spin" /> : "CREATE & PLAY"}</b>
            </button>
          </div>
        </section>
      )}

      {view === "join" && (
        <form className="race-room-form join-form" onSubmit={(event) => { event.preventDefault(); void joinRoom() }}>
          <label className="race-room-label">
            JOUW SPELERSNAAM
            <input maxLength={24} value={name} onChange={(event) => setName(event.target.value)} placeholder="Bijvoorbeeld Nova" {...NO_AUTOCORRECT} />
          </label>
          <label className="race-room-label code-label">
            ROOMCODE
            <input
              {...NO_AUTOCORRECT}
              inputMode="text"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="CQ-4821"
            />
          </label>
          <button className="arcade-button primary join-submit" disabled={busy || !configured || !name.trim() || !code.trim()} type="submit">
            {busy ? <LoaderCircle className="spin" /> : <Play />} JOIN ROOM
          </button>
        </form>
      )}

      {error && <div className="race-room-error" role="alert"><X /> {error}</div>}
      {view === "home" && (
        <div className="race-room-footnote">
          <Sparkles /> {account.status === "user" ? "Je online races worden opgeslagen in je profiel." : "Tip: log in om je races en overwinningen te bewaren."}
        </div>
      )}
    </main>
  )
}

type Connection = "connecting" | "live" | "unstable"
type Fatal = null | "kicked" | "missing" | "auth"

function RoomSession({ roomId, userId, onExit }: { roomId: string; userId: string; onExit: () => void }) {
  const account = useAccount()
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null)
  const [connection, setConnection] = useState<Connection>("connecting")
  const [fatal, setFatal] = useState<Fatal>(null)
  const [actionError, setError] = useState("")
  const [syncError, setSyncError] = useState("")
  const error = actionError || syncError
  const [notice, setNotice] = useState("")
  const [clockOffset, setClockOffset] = useState(0)
  const [actionBusy, setActionBusy] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [kickTarget, setKickTarget] = useState<string | null>(null)
  const client = useMemo(() => createClient(), [])

  const versionRef = useRef<string | null>(null)
  const statusRef = useRef<string>("waiting")
  const failures = useRef(0)
  const inFlight = useRef<Promise<void> | null>(null)
  const again = useRef(false)
  const alive = useRef(true)
  const busyRef = useRef(false)
  const clockSamples = useRef<{ offset: number; rtt: number; at: number }[]>([])
  const previousPlayers = useRef<Map<string, string> | null>(null)

  const applySnapshot = useCallback((next: RoomSnapshot) => {
    const previous = previousPlayers.current
    if (previous && next.room.status === "waiting") {
      const current = new Map(next.players.map((player) => [player.user_id, player.name]))
      const joined = next.players.filter((player) => !previous.has(player.user_id) && player.user_id !== userId)
      const left = [...previous.entries()].filter(([id]) => !current.has(id) && id !== userId)
      if (joined.length === 1) setNotice(`${joined[0].name} is de room binnengekomen.`)
      else if (joined.length > 1) setNotice(`${joined.length} spelers zijn de room binnengekomen.`)
      else if (left.length === 1) setNotice(`${left[0][1]} heeft de room verlaten.`)
      else if (left.length > 1) setNotice(`${left.length} spelers hebben de room verlaten.`)
    }
    previousPlayers.current = new Map(next.players.map((player) => [player.user_id, player.name]))
    statusRef.current = next.room.status
    setSnapshot(next)
  }, [userId])

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current) {
      again.current = true
      return inFlight.current
    }
    const run = (async () => {
      do {
        again.current = false
        const startedAt = Date.now()
        try {
          const result = await fetchRoomState(client, roomId, versionRef.current)
          if (!alive.current) return
          const finishedAt = Date.now()
          if (Number.isFinite(result.serverNow)) {
            // Keep the estimate from the fastest recent request: it is the most accurate.
            const samples = [...clockSamples.current, { offset: result.serverNow - (startedAt + finishedAt) / 2, rtt: finishedAt - startedAt, at: finishedAt }]
              .filter((sample) => finishedAt - sample.at < 60000)
              .slice(-12)
            clockSamples.current = samples
            const best = samples.reduce((a, b) => (b.rtt < a.rtt ? b : a))
            setClockOffset((old) => (Math.abs(old - best.offset) > 25 ? best.offset : old))
          }
          failures.current = 0
          setConnection("live")
          setSyncError("")
          if (!result.unchanged) {
            versionRef.current = result.version
            applySnapshot(result.snapshot)
          }
        } catch (reason) {
          if (!alive.current) return
          const code = errorCode(reason)
          if (code === "PLAYER_NOT_IN_ROOM" || code === "PLAYER_NOT_FOUND") { setFatal("kicked"); clearActiveRoom(); return }
          if (code === "ROOM_NOT_FOUND") { setFatal("missing"); clearActiveRoom(); return }
          if (code === "AUTHENTICATION_REQUIRED") { setFatal("auth"); return }
          failures.current += 1
          if (failures.current >= 2) setConnection("unstable")
          if (failures.current === 3 || failures.current % 10 === 0) logError("Room bijwerken", reason, { failures: failures.current })
          if (failures.current >= 3) setSyncError(userMessage(reason))
        }
      } while (again.current && alive.current)
    })()
    inFlight.current = run
    void run.finally(() => { inFlight.current = null })
    return run
  }, [applySnapshot, client, roomId])

  // Main sync loop: one small request per second during a race.
  useEffect(() => {
    alive.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const loop = async () => {
      await refresh()
      if (!alive.current) return
      const status = statusRef.current
      if (status === "closed") return
      const base = status === "running" ? 1000 : status === "finished" ? 2500 : 1500
      const hidden = typeof document !== "undefined" && document.hidden
      const delay = Math.min((hidden ? Math.max(base, 3000) : base) * (1 + failures.current), 6000)
      timer = setTimeout(() => void loop(), delay)
    }
    void loop()
    const onWake = () => { if (document.visibilityState === "visible") void refresh() }
    const onOnline = () => void refresh()
    document.addEventListener("visibilitychange", onWake)
    window.addEventListener("online", onOnline)
    return () => {
      alive.current = false
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onWake)
      window.removeEventListener("online", onOnline)
    }
  }, [refresh])

  // Realtime only for room-level changes (start, finish, close) so they arrive instantly.
  // It is optional: if it fails, the sync loop above still keeps everyone up to date.
  useEffect(() => {
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    const connect = async () => {
      if (!active) return
      try { await client.realtime.setAuth() } catch { /* the status callback reports problems */ }
      if (!active) return
      const next = client
        .channel(`race-room:${roomId}`, { config: { private: true } })
        .on("postgres_changes", { event: "*", schema: "public", table: "race_rooms", filter: `id=eq.${roomId}` }, () => { void refresh() })
      channel = next
      next.subscribe((status: string) => {
        if (!active || channel !== next) return
        if (status === "SUBSCRIBED") {
          attempts = 0
          void refresh()
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          clearTimeout(retry)
          const delay = Math.min(2000 * 2 ** attempts, 30000)
          attempts += 1
          retry = setTimeout(() => {
            if (!active) return
            const stale = channel
            channel = undefined
            if (stale) void client.removeChannel(stale)
            void connect()
          }, delay)
        }
      })
    }
    void connect()
    return () => {
      active = false
      clearTimeout(retry)
      if (channel) void client.removeChannel(channel)
    }
  }, [client, refresh, roomId])

  useEffect(() => {
    if (snapshot?.room.code) saveActiveRoom({ roomId, code: snapshot.room.code, userId })
    if (snapshot?.room.status === "closed") clearActiveRoom()
  }, [roomId, snapshot?.room.code, snapshot?.room.status, userId])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(""), 3000)
    return () => clearTimeout(timeout)
  }, [notice])

  const invoke = useCallback(async (name: string, args: Record<string, unknown> = {}) => {
    if (busyRef.current) return false
    busyRef.current = true
    setActionBusy(true)
    setError("")
    try {
      const { error: rpcError } = await withTimeout(client.rpc(name, args), 12000, name)
      if (rpcError) throw rpcError
      await refresh()
      return true
    } catch (reason) {
      logError(`Actie ${name}`, reason)
      setError(userMessage(reason))
      return false
    } finally {
      busyRef.current = false
      setActionBusy(false)
    }
  }, [client, refresh])

  const isHost = snapshot?.room.host_id === userId

  const exitRoom = useCallback(async () => {
    if (isHost && snapshot?.room.status !== "closed" && !confirmLeave) {
      setConfirmLeave(true)
      return
    }
    setConfirmLeave(false)
    const left = await invoke("leave_race_room", { p_room_id: roomId })
    // A player without connection may always leave; the server marks them offline.
    if (left || !isHost) onExit()
  }, [confirmLeave, invoke, isHost, onExit, roomId, snapshot?.room.status])

  if (fatal) {
    const text = fatal === "kicked" ? "De host heeft je uit deze room gehaald, of je hebt de room verlaten." : fatal === "missing" ? "Deze room bestaat niet meer." : "Je sessie is verlopen. Herlaad de pagina."
    return (
      <main className="race-arena race-room-shell">
        <div className="race-room-closed">
          <X />
          <h2>{fatal === "kicked" ? <>NIET MEER IN DE <span>ROOM</span></> : <>ROOM <span>WEG</span></>}</h2>
          <p>{text}</p>
          <button className="arcade-button primary" onClick={onExit}>TERUG NAAR RACE RUSH</button>
        </div>
      </main>
    )
  }

  if (!snapshot) {
    return (
      <main className="race-arena race-room-shell">
        <div className="race-room-loading"><LoaderCircle className="spin" /> LOBBY VERBINDEN...</div>
        {error && <div className="race-room-error" role="alert"><WifiOff /> {error}</div>}
        {error && <button className="arcade-button" onClick={onExit}><ArrowLeft /> TERUG</button>}
      </main>
    )
  }

  if (snapshot.room.status === "running" || snapshot.room.status === "finished") {
    return (
      <MultiplayerRace
        snapshot={snapshot}
        userId={userId}
        connection={connection}
        clockOffset={clockOffset}
        error={error}
        actionBusy={actionBusy}
        confirmLeave={confirmLeave}
        isAccount={account.status === "user"}
        onAction={invoke}
        onRefresh={refresh}
        onExit={exitRoom}
        onCancelLeave={() => setConfirmLeave(false)}
        onFinished={account.refreshProgress}
      />
    )
  }

  if (snapshot.room.status === "closed") {
    return (
      <main className="race-arena race-room-shell">
        <div className="race-room-closed">
          <X />
          <h2>ROOM <span>GESLOTEN</span></h2>
          <p>{isHost ? "Je hebt deze room gesloten." : "De host heeft de room gesloten of is te lang weggeweest."}</p>
          <button className="arcade-button primary" onClick={onExit}>TERUG NAAR RACE RUSH</button>
        </div>
      </main>
    )
  }

  const participating = snapshot.players.filter((player) => player.is_playing)
  const onlinePlaying = participating.filter((player) => player.online || player.user_id === userId).length
  const readyCount = participating.filter((player) => player.ready).length
  const room = snapshot.room
  const myPlayer = snapshot.players.find((player) => player.user_id === userId)
  const many = snapshot.players.length > 10

  return (
    <main className="race-arena race-room-shell">
      <div className="race-lobby-top">
        <button className="corner-back" onClick={() => void exitRoom()} disabled={actionBusy}><ArrowLeft /> {isHost ? "ROOM SLUITEN" : "ROOM VERLATEN"}</button>
        <div className="race-lobby-top-right">
          <RaceMusicToggle />
          <div className={connection === "live" ? "race-lobby-status online" : "race-lobby-status"}><i /> {connection === "live" ? "LIVE LOBBY" : connection === "connecting" ? "VERBINDEN..." : "OPNIEUW VERBINDEN"}</div>
        </div>
      </div>
      {confirmLeave && <ConfirmLeave onYes={() => void exitRoom()} onNo={() => setConfirmLeave(false)} busy={actionBusy} />}
      <section className="race-lobby-card">
        <div className="race-lobby-heading">
          <div>
            <div className="season"><Users /> MULTIPLAYER LOBBY · {room.mode === "class" ? "KLASMODUS" : "SPEELMODUS"}</div>
            <h2>ROOM <span>{room.code}</span></h2>
            <p>Host: <strong>{room.host_name}</strong> · {participating.length}/{room.max_players} spelers · {onlinePlaying} online · {readyCount} klaar</p>
          </div>
          <button className="race-copy-code" onClick={() => {
            if (!navigator.clipboard) { setNotice(`Roomcode: ${room.code}`); return }
            void navigator.clipboard.writeText(room.code).then(() => setNotice("Roomcode gekopieerd!")).catch(() => setNotice(`Roomcode: ${room.code}`))
          }}><Clipboard /> KOPIEER CODE</button>
        </div>
        <div className="race-lobby-capacity" aria-hidden="true"><i style={{ width: `${(participating.length / room.max_players) * 100}%` }} /></div>
        <div className="race-lobby-list-heading"><span>DEELNEMERS</span><span>ROL · STATUS</span></div>
        <div className={many ? "race-lobby-list many" : "race-lobby-list"}>
          {snapshot.players.map((player) => {
            const connected = player.online || player.user_id === userId
            const host = player.role === "host"
            const confirming = kickTarget === player.user_id
            return (
              <div className={isHost && !host ? "race-lobby-player removable" : "race-lobby-player"} key={player.user_id}>
                <span className="race-player-avatar" style={{ background: host ? "#ffc84a" : "#2874ff" }}>{player.name[0]?.toUpperCase() ?? "?"}</span>
                <div className="race-lobby-player-name">
                  <strong>{player.name}{player.user_id === userId && <small> JIJ</small>}</strong>
                  <span>{host ? "ROOM HOST" : player.is_playing ? "SPELER" : "SPECTATOR"}</span>
                </div>
                <span className={connected ? "race-player-status online" : "race-player-status"} title={connected ? "Online" : "Offline"}>
                  {connected ? <Wifi /> : <WifiOff />} {many ? "" : connected ? "ONLINE" : "OFFLINE"}
                </span>
                {player.is_playing && <span className={player.ready ? "race-ready ready" : "race-ready"}>{player.ready ? <Check /> : null}{player.ready ? "KLAAR" : "WACHT"}</span>}
                {isHost && !host && (
                  confirming ? (
                    <span className="race-kick-confirm">
                      <button className="race-kick yes" disabled={actionBusy} onClick={() => { setKickTarget(null); void invoke("kick_race_room_player", { p_room_id: room.id, p_user_id: player.user_id }) }}>WEG</button>
                      <button className="race-kick" onClick={() => setKickTarget(null)}><X /></button>
                    </span>
                  ) : (
                    <button className="race-kick" title={`${player.name} verwijderen`} aria-label={`${player.name} verwijderen`} onClick={() => setKickTarget(player.user_id)}><UserMinus /></button>
                  )
                )}
              </div>
            )
          })}
        </div>
        {room.mode === "class" && isHost && <div className="race-host-note"><Shield /> Je begeleidt de wedstrijd en doet niet mee aan rondes of scores.</div>}
        {notice && <div className="race-room-notice" role="status"><Radio /> {notice}</div>}
        {error && <div className="race-room-error" role="alert"><X /> {error}</div>}
        <div className="race-lobby-actions">
          {!isHost && myPlayer?.is_playing && (
            <button className={myPlayer.ready ? "arcade-button race-ready-button" : "arcade-button primary"} disabled={actionBusy} onClick={() => void invoke("set_race_room_ready", { p_room_id: room.id, p_ready: !myPlayer.ready })}>
              {myPlayer.ready ? "TOCH NIET KLAAR" : "IK BEN KLAAR!"}
            </button>
          )}
          {!isHost && <div className="race-host-note"><LoaderCircle className="spin" /> Wachten tot de host de race start...</div>}
          {isHost && (
            <button className="arcade-button primary" disabled={actionBusy || onlinePlaying < 2} onClick={() => void invoke("start_race_room", { p_room_id: room.id })}>
              {actionBusy ? <LoaderCircle className="spin" /> : <Play />} START GAME <small>{onlinePlaying < 2 ? "MIN. 2 SPELERS ONLINE" : `${participating.length} SPELERS`}</small>
            </button>
          )}
        </div>
      </section>
      <div className="race-room-footnote"><Sparkles /> Deelnemers en online status worden elke seconde bijgewerkt. Herlaad je de pagina? Dan kom je vanzelf terug in deze room.</div>
    </main>
  )
}

function ConfirmLeave({ onYes, onNo, busy }: { onYes: () => void; onNo: () => void; busy: boolean }) {
  return (
    <div className="race-confirm" role="alertdialog" aria-label="Room sluiten?">
      <strong>Room sluiten?</strong>
      <span>Als host sluit je de room voor alle spelers.</span>
      <div>
        <button className="arcade-button primary" onClick={onYes} disabled={busy}>JA, SLUITEN</button>
        <button className="arcade-button" onClick={onNo}>NEE, BLIJVEN</button>
      </div>
    </div>
  )
}

type Popup = { text: string; kind: "lead" | "streak" | "fast" | "broken" }

function MultiplayerRace({
  snapshot,
  userId,
  connection,
  clockOffset,
  error,
  actionBusy,
  confirmLeave,
  isAccount,
  onAction,
  onRefresh,
  onExit,
  onCancelLeave,
  onFinished,
}: {
  snapshot: RoomSnapshot
  userId: string
  connection: Connection
  clockOffset: number
  error: string
  actionBusy: boolean
  confirmLeave: boolean
  isAccount: boolean
  onAction: (name: string, args?: Record<string, unknown>) => Promise<boolean>
  onRefresh: () => Promise<void>
  onExit: () => void
  onCancelLeave: () => void
  onFinished: () => Promise<void>
}) {
  const [now, setNow] = useState(Date.now())
  const [typed, setTyped] = useState("")
  const [submittedRound, setSubmittedRound] = useState(0)
  const [notice, setNotice] = useState("")
  const [popup, setPopup] = useState<Popup | null>(null)
  const prevEvents = useRef<{ leader: string; streaks: Record<string, number>; correct: Record<string, number>; fastRound: number } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const room = snapshot.room
  const me = snapshot.players.find((player) => player.user_id === userId)
  const isSpectator = !me?.is_playing
  const isHost = room.host_id === userId
  const playing = useMemo(() => snapshot.players.filter((player) => player.is_playing), [snapshot.players])
  const many = playing.length > 8
  const sortedPlayers = useMemo(
    () => [...playing].sort((a, b) => b.score - a.score || b.correct - a.correct || a.name.localeCompare(b.name)),
    [playing],
  )
  const finishOrder = useMemo(() => finishingOrder(snapshot.players), [snapshot.players])
  const startedAt = room.started_at ? Date.parse(room.started_at) : now
  const elapsed = now + clockOffset - startedAt - 3000
  const finished = room.status === "finished"
  const iFinished = Boolean(me?.finished_at)
  const trackCountdown = !finished && elapsed < 0 ? Math.max(1, Math.ceil(-elapsed / 1000)) : null
  const trackGo = !finished && elapsed >= 0 && elapsed < 900
  const trackState = useMemo<TrackState>(() => ({
    cars: playing.map((player) => ({
      id: player.user_id,
      name: player.name,
      progress: player.correct / room.finish_words,
      isYou: player.user_id === userId,
      online: Boolean(player.online) || player.user_id === userId,
    })),
    countdown: trackCountdown,
    goFlash: trackGo,
    winnerId: finished ? finishOrder[0]?.user_id ?? null : null,
  }), [playing, room.finish_words, userId, finished, trackCountdown, trackGo, finishOrder])
  const elapsedRound = Math.max(0, elapsed)
  const round = Math.min(TOTAL_ROUNDS, Math.floor(elapsedRound / ROUND_MS) + 1)
  const roundProgress = elapsed < 0 ? 0 : elapsedRound % ROUND_MS
  const timeLeft = elapsed < 0 ? 10 : Math.max(0, Math.ceil((TYPE_MS - roundProgress) / 1000))
  const countdown = Math.max(1, Math.ceil(-elapsed / 1000))
  const afterFinishRound = room.finish_round !== null && round > room.finish_round
  const phase = elapsed < 0 ? "countdown" : afterFinishRound || elapsed >= TOTAL_ROUNDS * ROUND_MS ? "results" : roundProgress < TYPE_MS ? "typing" : "results"
  const word = RACE_WORDS[(round - 1) % RACE_WORDS.length]
  const myRank = sortedPlayers.findIndex((player) => player.user_id === userId) + 1

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    setTyped("")
    setSubmittedRound(0)
  }, [round])

  useEffect(() => {
    if (finished) return
    setMusicTrack("race")
    return () => setMusicTrack("home")
  }, [finished])

  // The server stored the result in the player's profile; reload it once.
  const reported = useRef(false)
  useEffect(() => {
    if (!finished || reported.current) return
    reported.current = true
    void onFinished().catch((reason) => logError("Profiel verversen na race", reason))
  }, [finished, onFinished])

  const canType = phase === "typing" && submittedRound !== round && !submitting && !iFinished
  useEffect(() => {
    const prev = prevEvents.current
    // With many players only the top 5 and the player themself trigger popups.
    const relevant = many ? sortedPlayers.filter((player, index) => index < 5 || player.user_id === userId) : sortedPlayers
    const top = sortedPlayers[0]
    const leader = top && top.score > 0 ? top.name : ""
    const fastRound = prev?.fastRound ?? 0
    const scorer = prev ? sortedPlayers.find((p) => p.correct > (prev.correct[p.user_id] ?? 0)) : undefined
    let nextFast = fastRound
    let text = ""
    let kind: Popup["kind"] = "lead"
    if (prev && !finished) {
      if (scorer && fastRound !== round) { nextFast = round; text = `${scorer.name.toUpperCase()} IS DE SNELSTE DEZE RONDE!`; kind = "fast" }
      const broken = relevant.find((p) => p.streak === 0 && (prev.streaks[p.user_id] ?? 0) >= 3)
      if (broken) { text = `${broken.name.toUpperCase()} · COMBO VERBROKEN!`; kind = "broken" }
    }
    prevEvents.current = { leader, streaks: Object.fromEntries(sortedPlayers.map((p) => [p.user_id, p.streak])), correct: Object.fromEntries(sortedPlayers.map((p) => [p.user_id, p.correct])), fastRound: nextFast }
    if (!prev || finished) return
    if (leader && leader !== prev.leader) { text = `${leader.toUpperCase()} NEEMT DE LEIDING!`; kind = "lead" }
    for (const p of relevant) if ((p.streak === 3 || p.streak === 5 || p.streak === 8) && prev.streaks[p.user_id] !== p.streak) { text = `${p.name.toUpperCase()} · COMBO x${p.streak}!`; kind = "streak" }
    if (!text) return
    setPopup({ text, kind }); playPopupSound()
    const t = setTimeout(() => setPopup(null), 1800)
    return () => clearTimeout(t)
  }, [sortedPlayers, finished, round, many, userId])

  useEffect(() => {
    if (canType) inputRef.current?.focus()
  }, [canType, round])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(""), 1800)
    return () => clearTimeout(timeout)
  }, [notice])

  const submit = async () => {
    if (submittingRef.current || submittedRound === round || phase !== "typing" || iFinished) return
    if (typed.trim().toLowerCase() !== word) {
      playErrorSound()
      setNotice("FOUT WOORD · BLIJF FOCUSSEN")
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    const answerRound = round
    try {
      const { data, error: submitError } = await withTimeout(createClient().rpc("submit_race_answer", {
        p_room_id: room.id,
        p_round: answerRound,
        p_answer: typed.trim(),
      }), 8000, "submit_race_answer")
      if (submitError) throw submitError
      const result = data as { correct?: boolean; points?: number; place?: number; finished?: boolean } | null
      if (!result?.correct) {
        setNotice("ANTWOORD NIET GOEDGEKEURD")
        return
      }
      setSubmittedRound(answerRound)
      playCorrectSound()
      setNotice(result.finished ? "🏁 JIJ BENT OVER DE FINISH!" : `+${result.points ?? 0} PUNTEN · PLAATS ${result.place ?? "-"}`)
      void onRefresh()
    } catch (reason) {
      const code = errorCode(reason)
      if (code === "ANSWER_ALREADY_SCORED") setSubmittedRound(answerRound)
      if (code === "ROUND_OUT_OF_SYNC" || code === "ROUND_NOT_STARTED") void onRefresh()
      if (code !== "ANSWER_ALREADY_SCORED") logError("Antwoord insturen", reason, { round: answerRound })
      setNotice(userMessage(reason).toUpperCase())
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const leaveConfirm = confirmLeave ? <ConfirmLeave onYes={onExit} onNo={onCancelLeave} busy={actionBusy} /> : null

  if (finished) {
    const winner = finishOrder[0]
    const myPlace = finishOrder.findIndex((player) => player.user_id === userId) + 1
    const podium = finishOrder.slice(0, 3)
    return (
      <main className="race-arena race-room-shell race-multiplayer-game race-fit race-finished-screen">
        <div className="race-arena-top">
          <button className="corner-back" onClick={() => void onExit()} disabled={actionBusy}><ArrowLeft /> {isHost ? "ROOM SLUITEN" : "ROOM VERLATEN"}</button>
          <div><div className="season"><Trophy /> RACE COMPLETE · {room.code}</div><h2>FINAL <span>RESULTS</span></h2></div>
          <div className="race-status"><i /> FINISHED</div>
        </div>
        {leaveConfirm}
        <div className="race-finish-heading">
          <p>{winner ? `${winner.name} is de kampioen! 🏆` : "Geen winnaar deze keer."}</p>
          {myPlace > 0 && (
            <div className={myPlace === 1 ? "race-my-result win" : "race-my-result"}>
              {myPlace === 1 ? "🎉 JIJ HEBT GEWONNEN!" : myPlace <= 3 ? `🥈 Super! Je werd ${myPlace}e van ${finishOrder.length}.` : `Je werd ${myPlace}e van ${finishOrder.length}. Volgende keer pak je ze!`}
              {isAccount ? <small> Je resultaat is opgeslagen in je profiel.</small> : <small> Log in om je resultaten te bewaren.</small>}
            </div>
          )}
        </div>
        <div className="race-podium">
          {podium.map((player, index) => (
            <div key={player.user_id} className={`race-podium-step p${index + 1}${player.user_id === userId ? " you" : ""}`}>
              <span>{["🥇", "🥈", "🥉"][index]}</span>
              <strong>{player.name}</strong>
              <small>{player.score} pt · {player.correct}/{room.finish_words}</small>
            </div>
          ))}
        </div>
        <div className="final-leaderboard race-final-scroll">
          {finishOrder.map((player, index) => (
            <div className={player.user_id === userId ? "final-row you" : "final-row"} key={player.user_id}>
              <strong>{String(index + 1).padStart(2, "0")}</strong><span>{player.name}{player.user_id === userId ? " · JIJ" : ""}</span>
              <b>{player.score}</b><small>{player.finished_at ? "🏁 FINISH" : `${player.correct}/${room.finish_words} woorden`} · streak {player.streak}</small>
            </div>
          ))}
        </div>
        {error && <div className="race-room-error" role="alert">{error}</div>}
        <div className="race-finish-actions">
          {isHost ? (
            <button className="arcade-button primary" onClick={() => void onAction("reset_race_room", { p_room_id: room.id })} disabled={actionBusy}><Zap /> NOG EEN RACE · TERUG NAAR LOBBY</button>
          ) : (
            <div className="race-host-note"><Shield /> Wacht tot de host een nieuwe race start.</div>
          )}
          <button className="arcade-button race-back-button" onClick={() => void onExit()} disabled={actionBusy}><ArrowLeft /> {isHost ? "ROOM SLUITEN & TERUG" : "TERUG NAAR RACE RUSH"}</button>
        </div>
      </main>
    )
  }

  return (
    <main className="race-arena race-room-shell race-multiplayer-game race-fit">
      <div className="race-arena-top">
        <button className="corner-back" onClick={() => void onExit()} disabled={actionBusy}><LogOut /> EXIT ROOM</button>
        <div><div className="season"><Keyboard /> {isSpectator ? "HOST SPECTATOR" : "TYPE BATTLE"} · {room.code}</div><h2>ROUND <span>{String(round).padStart(2, "0")} / {TOTAL_ROUNDS}</span></h2></div>
        <div className="race-top-right">
          <RaceMusicToggle />
          <div className={connection === "live" ? "race-status" : "race-status warn"}>{connection === "live" ? <><i /> LIVE · {playing.length} SPELERS</> : <><RefreshCw className="spin" /> OPNIEUW VERBINDEN</>}</div>
        </div>
      </div>
      {leaveConfirm}
      <RaceTrack state={trackState} />
      <div className="race-grid">
        <section className="race-center">
          <div className="race-popup-slot">{popup ? <div key={popup.text} className={`race-popup ${popup.kind}`}><Flame /> {popup.text}</div> : notice ? <div className="race-popup notice"><Flame /> {notice}</div> : phase !== "typing" ? <div key={`tip-${round}-${phase}`} className="race-popup tip"><Lightbulb /> TIP: {tipForRound(round)}</div> : null}</div>
          <div className={`reveal-stage ${phase}`}>
            <div className="round-state">{phase === "countdown" ? String(countdown) : iFinished ? "FINISHED!" : phase === "typing" ? "TYPE NOW" : "ROUND OVER"}</div>
            {phase === "typing" || phase === "results" ? <div className="race-word">{word}</div> : <div className="race-hidden-word">???</div>}
            <div className="race-timer">{phase === "typing" ? `${timeLeft}s` : phase === "results" ? (room.finish_round ? "LAATSTE RONDE" : "SCORED") : "10s ROUND"}</div>
          </div>
          {isSpectator ? (
            <div className="race-host-spectator">
              <Shield />
              <div><strong>HOST SPECTATOR · {room.mode === "class" ? "KLASMODUS" : "SPECTATOR"}</strong><span>Je speelt niet mee. Volg hier de voortgang van alle {playing.length} deelnemers.</span></div>
            </div>
          ) : iFinished ? (
            <div className="race-host-spectator race-finished-me">
              <Trophy />
              <div><strong>JIJ BENT OVER DE FINISH! 🏁</strong><span>Plaats {finishOrder.findIndex((player) => player.user_id === userId) + 1} · wacht tot de ronde voorbij is.</span></div>
            </div>
          ) : (
            <div className="race-input-panel">
              <span>TYPE THE WORD</span>
              <input
                ref={inputRef}
                {...NO_AUTOCORRECT}
                enterKeyHint="send"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit() }}
                disabled={!canType}
                placeholder={phase === "typing" ? (submittedRound === round ? "Goed! Wacht op de volgende ronde..." : "Typ het woord...") : "Maak je klaar..."}
                aria-label="Typ het woord"
              />
              <button className="arcade-button primary" disabled={!canType} onClick={() => void submit()}>
                {submitting ? <LoaderCircle className="spin" /> : <Check />} SUBMIT <span>ENTER</span>
              </button>
            </div>
          )}
          {error && <div className="race-room-error" role="alert"><WifiOff /> {error}</div>}
          <div className="race-rules"><span><Zap /> FASTEST CORRECT WINS</span><span><span className="clock-icon">◷</span> 10 SECOND ROUND</span><span><Sparkles /> {room.finish_words} WOORDEN = FINISH</span></div>
        </section>
        <Leaderboard
          players={sortedPlayers}
          userId={userId}
          hostId={room.host_id}
          spectator={isSpectator}
          compact={many}
          myRank={myRank}
          progress={Math.floor(Math.min(100, Math.max(0, (elapsed / (TOTAL_ROUNDS * ROUND_MS)) * 100)))}
        />
      </div>
    </main>
  )
}

const Leaderboard = memo(function Leaderboard({ players, userId, hostId, spectator, compact, myRank, progress }: {
  players: RoomPlayer[]
  userId: string
  hostId: string
  spectator: boolean
  compact: boolean
  myRank: number
  progress: number
}) {
  const rounded = Math.floor(progress)
  return (
    <aside className={compact ? "race-leaderboard race-live-host-board compact" : "race-leaderboard race-live-host-board"}>
      <div className="leaderboard-heading"><div><span>{spectator ? "SPECTATOR VIEW" : "LIVE RANKING"}</span><h3>LEADERBOARD</h3></div><Trophy /></div>
      {!spectator && myRank > 0 && compact && <div className="race-my-rank">JIJ STAAT OP <b>#{myRank}</b> VAN {players.length}</div>}
      {players.map((player, index) => (
        <div className={player.user_id === userId ? "leader-row you" : "leader-row"} key={player.user_id}>
          <strong>{index + 1}</strong>
          <span className="leader-avatar" style={{ background: player.user_id === hostId ? "#ffc84a" : "#2874ff" }}>{player.name[0]?.toUpperCase() ?? "?"}</span>
          <div><b>{player.name}{player.user_id === userId && <small> JIJ</small>}</b><span>{player.finished_at ? "🏁 FINISH" : player.streak >= 3 ? `COMBO x${player.streak}` : player.online || player.user_id === userId ? "ACTIEF" : "OFFLINE"}</span></div>
          <em>{player.score.toLocaleString("nl-NL")}</em>
          {index === 0 && <Crown className="leader-crown" />}
        </div>
      ))}
      <div className="race-host-progress"><span>ROUND PROGRESS</span><b>{rounded}%</b><i><em style={{ width: `${rounded}%` }} /></i></div>
    </aside>
  )
})
