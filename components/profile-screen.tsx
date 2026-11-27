"use client"

import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, LoaderCircle, LogIn, RefreshCw, Trophy } from "lucide-react"
import { useAccount } from "@/components/account-provider"
import { ACHIEVEMENTS, AVATARS, GAME_NAMES, avatarById } from "@/lib/achievements"
import { levelForXp, pendingResults, subscribeProgress, xpForLevel, type LocalStats, type ServerStat } from "@/lib/progress"
import { logError, userMessage } from "@/lib/errors"

const formatNumber = (value: number) => value.toLocaleString("nl-NL")

function describeResult(gameId: string, result: Record<string, unknown>, won: boolean | null) {
  const n = (key: string) => (typeof result[key] === "number" ? (result[key] as number) : null)
  if (gameId === "race-online") return `Plaats ${n("place")} van ${n("players")} · ${n("score")} punten`
  if (gameId === "race-solo") return `Plaats ${n("place")} van 4 · ${n("score")} punten`
  if (gameId === "adventure") return `Level ${n("level")} · ${String(result.medal ?? "").toUpperCase()} · ${n("time")}s`
  if (gameId === "practice") return `${n("wpm")} WPM · ${n("accuracy")}% nauwkeurig`
  if (gameId === "monsters") return `Wave ${n("wave")} · ${formatNumber(n("score") ?? 0)} punten`
  if (gameId.includes(":")) return `Level ${n("level")} · ${"★".repeat(n("stars") ?? 0)}${"☆".repeat(3 - (n("stars") ?? 0))}`
  return won ? "Gewonnen" : "Gespeeld"
}

function bestLine(stat: ServerStat) {
  if (stat.game_id === "race-online" || stat.game_id === "race-solo") return `${formatNumber(stat.best_score)} punten${stat.best_place ? ` · beste plaats ${stat.best_place}` : ""}`
  if (stat.game_id === "practice") return `${stat.best_wpm} WPM`
  if (stat.game_id === "monsters") return `wave ${stat.best_wave} · ${formatNumber(stat.best_score)} punten`
  if (stat.game_id === "adventure") return `level ${stat.best_score} · ${stat.best_wpm} WPM`
  return `${stat.best_score} ★ beste level`
}

export function ProfileScreen({ stats, guestName, onBack, onLogin }: { stats: LocalStats; guestName: string; onBack: () => void; onLogin: () => void }) {
  const account = useAccount()
  const [pending, setPending] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [message, setMessage] = useState("")
  const progress = account.progress

  useEffect(() => {
    setPending(pendingResults())
    return subscribeProgress((event) => { if (event.type === "sync") setPending(event.pending) })
  }, [])

  useEffect(() => {
    if (account.status === "user") void account.refreshProgress()
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.status])

  const xp = progress ? progress.profile.xp + 0 : stats.xp
  const level = levelForXp(Math.max(xp, stats.xp))
  const shownXp = Math.max(xp, stats.xp)
  const from = xpForLevel(level)
  const to = xpForLevel(level + 1)
  const percent = Math.min(100, Math.round(((shownXp - from) / Math.max(1, to - from)) * 100))
  const totals = useMemo(() => {
    const rows = progress?.stats ?? []
    return rows.reduce((acc, row) => ({ plays: acc.plays + row.plays, wins: acc.wins + row.wins, losses: acc.losses + row.losses }), { plays: 0, wins: 0, losses: 0 })
  }, [progress])
  const unlocked = new Set((progress?.achievements ?? []).map((achievement) => achievement.id))
  const avatar = avatarById(account.avatar)
  const name = account.username ?? guestName
  const winRate = totals.wins + totals.losses > 0 ? Math.round((totals.wins / (totals.wins + totals.losses)) * 100) : null
  const stars = (progress?.levels ?? []).reduce((sum, row) => sum + (row.game_id.includes(":") ? row.stars : 0), 0)
  const golds = (progress?.levels ?? []).filter((row) => row.medal === "gold").length

  const reload = async () => {
    setRefreshing(true)
    setMessage("")
    try {
      await account.refreshProgress()
    } catch (reason) {
      logError("Profiel verversen", reason)
      setMessage(userMessage(reason))
    } finally {
      setRefreshing(false)
    }
  }

  const chooseAvatar = async (id: string) => {
    setMessage("")
    try {
      await account.setAvatar(id)
    } catch (reason) {
      logError("Avatar wijzigen", reason)
      setMessage(userMessage(reason, "Je avatar kon niet worden opgeslagen."))
    }
  }

  return (
    <section className="overlay-scene profile-scene">
      <button className="corner-back" onClick={onBack}><ArrowLeft /> MENU</button>
      <div className="profile-panel">
        <header className="profile-head">
          <span className="profile-avatar" style={{ background: avatar.color }} aria-hidden="true">{avatar.emoji}</span>
          <div className="profile-id">
            <div className="season">{account.status === "user" ? "SPELERSPROFIEL" : "GASTPROFIEL · ALLEEN OP DIT APPARAAT"}</div>
            <h2>{name.toUpperCase()}</h2>
            <div className="profile-level">
              <b>LEVEL {level}</b>
              <span className="profile-xpbar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${percent}%` }} /></span>
              <small>{formatNumber(shownXp)} XP · nog {formatNumber(Math.max(0, to - shownXp))} XP tot level {level + 1}</small>
            </div>
          </div>
          {account.status === "user" && (
            <button className="hud-icon profile-refresh" onClick={() => void reload()} aria-label="Profiel verversen" disabled={refreshing}>
              {refreshing ? <LoaderCircle className="spin" /> : <RefreshCw />}
            </button>
          )}
        </header>

        {account.status !== "user" && (
          <div className="profile-guest">
            <strong>Bewaar je voortgang voor altijd!</strong>
            <span>Met een account (alleen gebruikersnaam en wachtwoord) verlies je nooit meer je scores, ook niet op een andere computer.</span>
            <button className="arcade-button primary" onClick={onLogin}><LogIn /> INLOGGEN / ACCOUNT MAKEN</button>
          </div>
        )}
        {account.progressError && <div className="race-room-error" role="alert">{account.progressError}</div>}
        {message && <div className="race-room-error" role="alert">{message}</div>}
        {pending > 0 && <div className="race-room-notice" role="status">{pending} resultaat{pending === 1 ? "" : "en"} wordt nog opgeslagen zodra er verbinding is.</div>}

        <div className="profile-stats">
          <div><strong>{account.status === "user" ? totals.plays : "–"}</strong><small>GAMES GESPEELD</small></div>
          <div><strong>{account.status === "user" ? totals.wins : "–"}</strong><small>GEWONNEN</small></div>
          <div><strong>{account.status === "user" ? totals.losses : "–"}</strong><small>VERLOREN</small></div>
          <div><strong>{winRate === null ? "–" : `${winRate}%`}</strong><small>WINST %</small></div>
          <div><strong>{stats.best}</strong><small>BESTE WPM</small></div>
          <div><strong>{formatNumber(progress?.profile.words_typed ?? stats.words)}</strong><small>WOORDEN GETYPT</small></div>
          <div><strong>🔥 {progress?.profile.streak_days ?? stats.streak}</strong><small>DAGEN STREAK</small></div>
          <div><strong>⭐ {stars}</strong><small>STERREN</small></div>
          <div><strong>🥇 {golds}</strong><small>GOUD</small></div>
        </div>

        {account.status === "user" && (
          <>
            <h3 className="profile-title"><Trophy /> HIGHSCORES PER GAME</h3>
            {progress && progress.stats.length > 0 ? (
              <div className="profile-games">
                {[...progress.stats].sort((a, b) => b.plays - a.plays).map((stat) => (
                  <div key={stat.game_id} className="profile-game">
                    <strong>{GAME_NAMES[stat.game_id] ?? stat.game_id}</strong>
                    <span>{bestLine(stat)}</span>
                    <small>{stat.plays}× gespeeld{stat.wins + stat.losses > 0 ? ` · ${stat.wins} gewonnen · ${stat.losses} verloren` : ""}</small>
                  </div>
                ))}
              </div>
            ) : progress ? (
              <p className="account-hint">Nog geen games gespeeld. Speel een game en kom terug!</p>
            ) : (
              <p className="account-hint"><LoaderCircle className="spin" /> Laden...</p>
            )}

            <h3 className="profile-title">🏅 BADGES · {unlocked.size}/{ACHIEVEMENTS.length}</h3>
            <div className="profile-badges">
              {ACHIEVEMENTS.map((achievement) => (
                <div key={achievement.id} className={unlocked.has(achievement.id) ? "profile-badge on" : "profile-badge"} title={achievement.description}>
                  <span aria-hidden="true">{unlocked.has(achievement.id) ? achievement.icon : "🔒"}</span>
                  <strong>{achievement.title}</strong>
                  <small>{achievement.description}</small>
                </div>
              ))}
            </div>

            {progress && progress.recent.length > 0 && (
              <>
                <h3 className="profile-title">🕹️ LAATST GESPEELD</h3>
                <div className="profile-recent">
                  {progress.recent.map((event, index) => (
                    <div key={`${event.created_at}-${index}`} className={event.won === true ? "win" : event.won === false ? "loss" : ""}>
                      <strong>{GAME_NAMES[event.game_id] ?? event.game_id}</strong>
                      <span>{describeResult(event.game_id, event.result, event.won)}</span>
                      <small>+{event.xp} XP · {new Date(event.created_at).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}</small>
                    </div>
                  ))}
                </div>
              </>
            )}

            <h3 className="profile-title">🎨 KIES JE AVATAR</h3>
            <div className="profile-avatars">
              {AVATARS.map((option) => (
                <button key={option.id} className={option.id === avatar.id ? "active" : ""} style={{ background: option.color }} onClick={() => void chooseAvatar(option.id)} aria-label={`Avatar ${option.id}`} aria-pressed={option.id === avatar.id}>
                  {option.emoji}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
