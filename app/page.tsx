"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ArrowLeft, LoaderCircle, Lock, LogIn, LogOut, Music2, Play, Settings, Sparkles, Trophy, Volume2, VolumeX, Zap } from "lucide-react"
import { TypingAdventure } from "@/components/typing-adventure"
import { PracticeArena } from "@/components/practice-arena"
import { MonsterDefense } from "@/components/monster-defense"
import { CyberDetective } from "@/components/cyber-detective"
import { FakeOrFact } from "@/components/fake-or-fact"
import { AiLab } from "@/components/ai-lab"
import { DigitalFootprint } from "@/components/digital-footprint"
import { RaceRush } from "@/components/race-rush"
import { AccountProvider, useAccount } from "@/components/account-provider"
import { AccountScreen } from "@/components/account-screen"
import { ProfileScreen } from "@/components/profile-screen"
import { ErrorBoundary } from "@/components/error-boundary"
import { setAudioPrefs, setMusicTrack, unlockAudio } from "@/lib/race-audio"
import { RobotMascot } from "@/components/robot-mascot"
import { levelForXp, readStats, subscribeProgress, type LocalStats } from "@/lib/progress"
import { achievementById, avatarById } from "@/lib/achievements"
import { onStorageScopeChange, readJSON, scopedKey, writeJSON } from "@/lib/storage"
import { logError } from "@/lib/errors"

type Screen = "home" | "select" | "modes" | "race" | "practice" | "adventure" | "monsters" | "detective" | "fact" | "lab" | "footprint" | "records" | "settings" | "account"
type Profile = { name: string; avatar: string }
const SCREENS: Screen[] = ["home", "select", "modes", "race", "practice", "adventure", "monsters", "detective", "fact", "lab", "footprint", "records", "settings", "account"]
const SCREEN_KEY = "cyberquest-screen"
const PROFILE_KEY = "keyquest-profile"
const formatNumber = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ".")

type Toast = { id: number; icon: string; title: string; text: string }

export default function Page() {
  return (
    <AccountProvider>
      <CyberQuest />
    </AccountProvider>
  )
}

function useStats() {
  const [stats, setStats] = useState<LocalStats>({ xp: 0, streak: 0, best: 0, words: 0 })
  useEffect(() => {
    setStats(readStats())
    const offScope = onStorageScopeChange(() => setStats(readStats()))
    const offProgress = subscribeProgress((event) => { if (event.type === "stats") setStats(event.stats) })
    return () => { offScope(); offProgress() }
  }, [])
  return stats
}

function CyberQuest() {
  const account = useAccount()
  const [screen, setScreenState] = useState<Screen>("home")
  const [profile, setProfile] = useState<Profile>({ name: "Nova", avatar: "blue" })
  const stats = useStats()
  const [sound, setSound] = useState(true)
  // Home music always starts OFF and is never remembered as ON: opening the site never plays music.
  const [music, setMusic] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [restored, setRestored] = useState(false)

  const setScreen = useCallback((next: Screen) => {
    setScreenState(next)
    try { sessionStorage.setItem(SCREEN_KEY, next) } catch { /* ignore */ }
  }, [])

  // A refresh brings the player back to the screen they were on (e.g. a running race).
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(SCREEN_KEY) as Screen | null
      if (saved && SCREENS.includes(saved)) setScreenState(saved === "account" ? "home" : saved)
    } catch { /* ignore */ }
    setRestored(true)
  }, [])

  // The guest name is stored per account as well, so children do not see each other's name.
  useEffect(() => {
    const load = () => {
      const saved = readJSON<Partial<Profile>>(scopedKey(PROFILE_KEY), {})
      setProfile({ name: typeof saved.name === "string" && saved.name.trim() ? saved.name.slice(0, 16) : "Nova", avatar: typeof saved.avatar === "string" ? saved.avatar : "blue" })
    }
    load()
    return onStorageScopeChange(load)
  }, [])
  const updateProfile = (next: Profile) => {
    setProfile(next)
    writeJSON(scopedKey(PROFILE_KEY), next)
  }

  const pushToast = useCallback((toast: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random()
    setToasts((list) => [...list.slice(-2), { ...toast, id }])
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 4200)
  }, [])

  useEffect(() => subscribeProgress((event) => {
    if (event.type !== "achievements") return
    for (const id of event.ids) {
      const achievement = achievementById(id)
      if (achievement) pushToast({ icon: achievement.icon, title: "NIEUWE BADGE!", text: achievement.title })
    }
  }), [pushToast])

  // Level-up celebration.
  const level = levelForXp(stats.xp)
  const [shownLevel, setShownLevel] = useState<number | null>(null)
  useEffect(() => {
    if (shownLevel !== null && level > shownLevel) pushToast({ icon: "🎉", title: `LEVEL ${level}!`, text: "Je bent een level omhoog gegaan." })
    setShownLevel(level)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level])
  useEffect(() => { setShownLevel(null) }, [account.userId])

  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => logError("Niet-afgehandelde fout", event.reason)
    window.addEventListener("unhandledrejection", onRejection)
    return () => window.removeEventListener("unhandledrejection", onRejection)
  }, [])

  useEffect(() => { setAudioPrefs({ music, sound }) }, [music, sound])
  useEffect(() => {
    window.addEventListener("pointerdown", unlockAudio)
    window.addEventListener("keydown", unlockAudio)
    return () => { window.removeEventListener("pointerdown", unlockAudio); window.removeEventListener("keydown", unlockAudio) }
  }, [])
  // Child effects run before this one, so the race screen must not be overridden here.
  useEffect(() => { if (screen !== "race" && screen !== "monsters") setMusicTrack(screen === "practice" || screen === "adventure" ? null : "home") }, [screen])

  const awardToast = useCallback((xp: number) => {
    if (xp > 0) pushToast({ icon: "⚡", title: `+${xp} XP`, text: account.status === "user" ? "Opgeslagen in je profiel" : "Log in om dit te bewaren" })
  }, [account.status, pushToast])

  const displayName = account.username ?? profile.name
  const avatar = avatarById(account.avatar)

  // Games must not start before we know who is playing (otherwise progress could land in the wrong account).
  if (account.status === "loading" || !restored) {
    return <main className="arcade-shell"><div className="cq-loading"><LoaderCircle className="spin" /> CYBERQUEST LADEN...</div></main>
  }

  const toastLayer = <div className="cq-toasts" aria-live="polite">{toasts.map((toast) => <div key={toast.id} className="cq-toast"><span>{toast.icon}</span><div><b>{toast.title}</b><small>{toast.text}</small></div></div>)}</div>
  const guard = (node: ReactNode, label: string) => <ErrorBoundary key={`${screen}-${account.userId ?? "guest"}`} label={label} onReset={() => setScreen("home")}>{node}</ErrorBoundary>

  let game: ReactNode = null
  if (screen === "race") game = <RaceRush onBack={() => setScreen("modes")} playerName={displayName} onAward={awardToast} />
  if (screen === "monsters") game = <MonsterDefense onBack={() => setScreen("modes")} onAward={awardToast} />
  if (screen === "detective") game = <CyberDetective onBack={() => setScreen("select")} onAward={awardToast} />
  if (screen === "fact") game = <FakeOrFact onBack={() => setScreen("select")} onAward={awardToast} />
  if (screen === "footprint") game = <DigitalFootprint onBack={() => setScreen("select")} onAward={awardToast} />
  if (screen === "lab") game = <AiLab onBack={() => setScreen("select")} onAward={awardToast} />
  if (screen === "practice") game = <PracticeArena onBack={() => setScreen("modes")} onAward={awardToast} />
  if (game) return <>{guard(game, screen)}{toastLayer}</>

  return (
    <main className="arcade-shell">
      <div className="starfield" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /></div>
      <div className="arcade-world">
        <header className="game-hud">
          <button className="hud-brand" onClick={() => setScreen("home")}><span className="logo-badge">K</span><span>CYBER<span>QUEST</span></span></button>
          <div className="hud-actions">
            <button aria-label={sound ? "Geluidseffecten uitzetten" : "Geluidseffecten aanzetten"} aria-pressed={sound} title={sound ? "Geluidseffecten AAN" : "Geluidseffecten UIT"} className={sound ? "hud-icon active" : "hud-icon"} onClick={() => setSound(!sound)}>{sound ? <Volume2 /> : <VolumeX />}</button>
            <button aria-label={music ? "Muziek uitzetten" : "Muziek aanzetten"} aria-pressed={music} title={music ? "Muziek staat AAN" : "Muziek staat UIT"} className={music ? "music-toggle on" : "music-toggle"} onClick={() => setMusic(!music)}>
              {music ? <Music2 /> : <VolumeX />}<span>MUZIEK {music ? "AAN" : "UIT"}</span>
            </button>
            <button className="hud-profile" onClick={() => setScreen("records")} title="Mijn profiel">
              <b style={account.status === "user" ? { background: avatar.color } : undefined}>{account.status === "user" ? avatar.emoji : displayName[0]?.toUpperCase()}</b>
              <span>{displayName}<small>LEVEL {String(level).padStart(2, "0")}{account.status === "user" ? "" : " · GAST"}</small></span>
            </button>
            {account.status !== "user" && account.configured && <button className="hud-login" onClick={() => setScreen("account")}><LogIn /> INLOGGEN</button>}
          </div>
        </header>

        {guard(
          <>
            {screen === "home" && <Home setScreen={setScreen} stats={stats} loggedIn={account.status === "user"} configured={account.configured} />}
            {screen === "select" && <Select onBack={() => setScreen("home")} onNext={(id) => setScreen(id === "02" ? "detective" : id === "03" ? "fact" : id === "04" ? "lab" : id === "05" ? "footprint" : "modes")} />}
            {screen === "modes" && <Modes onBack={() => setScreen("select")} onRace={() => setScreen("race")} onAdventure={() => setScreen("adventure")} onPractice={() => setScreen("practice")} onMonsters={() => setScreen("monsters")} />}
            {screen === "adventure" && <TypingAdventure onBack={() => setScreen("modes")} onAward={awardToast} />}
            {screen === "records" && <ProfileScreen stats={stats} guestName={profile.name} onBack={() => setScreen("home")} onLogin={() => setScreen("account")} />}
            {screen === "settings" && <SettingsPanel profile={profile} setProfile={updateProfile} sound={sound} music={music} setSound={setSound} setMusic={setMusic} onBack={() => setScreen("home")} onAccount={() => setScreen("account")} />}
            {screen === "account" && <AccountScreen onBack={() => setScreen("home")} onDone={() => setScreen("records")} />}
          </>,
          screen,
        )}

        <footer className="game-footer"><span>CYBERQUEST ARCADE · SEIZOEN 03</span><span>TOETSENBORD / TYPEN OM TE SPELEN</span><span>v1.5.0</span></footer>
      </div>
      {toastLayer}
    </main>
  )
}

function Home({ setScreen, stats, loggedIn, configured }: { setScreen: (s: Screen) => void; stats: LocalStats; loggedIn: boolean; configured: boolean }) {
  return (
    <section className="home-screen">
      <RobotMascot />
      <div className="title-lockup"><div className="season"><Sparkles /> SEIZOEN 03 · NEON CIRCUITS</div><h1>CYBER<span>QUEST</span></h1><p>TYPE. RACE. <b>CONQUER.</b></p></div>
      <div className="menu-stack">
        <button className="arcade-button primary" onClick={() => setScreen("select")}><Play /> SPELEN <small>ENTER</small></button>
        <button className="arcade-button" onClick={() => setScreen("records")}><Trophy /> MIJN PROFIEL</button>
        {!loggedIn && configured && <button className="arcade-button" onClick={() => setScreen("account")}><LogIn /> INLOGGEN / ACCOUNT MAKEN</button>}
        <button className="arcade-button" onClick={() => setScreen("settings")}><Settings /> INSTELLINGEN</button>
      </div>
      <div className="home-stats"><span><b>{formatNumber(stats.xp)}</b><small>XP TOTAAL</small></span><span><b>{stats.streak}</b><small>DAGEN STREAK</small></span><span><b>{stats.best}</b><small>BESTE WPM</small></span></div>
    </section>
  )
}

const games = [{ number: "01", title: "TYPE", accent: "BATTLE", category: "Typing & Keyboard Skills", description: "Test je typesnelheid en neem het op tegen vrienden of bots.", available: true }, { number: "02", title: "CYBER", accent: "DETECTIVE", category: "Internet Safety & Privacy", description: "Onderzoek verdachte berichten, nepwebsites, phishing en online scams.", available: true }, { number: "03", title: "FAKE", accent: "OR FACT", category: "Fake News & Media Literacy", description: "Kun jij echt nieuws onderscheiden van fake news?", available: true }, { number: "04", title: "AI", accent: "LAB", category: "Artificial Intelligence", description: "Ontdek hoe AI werkt, waar het goed in is en waar het fouten maakt.", available: true }, { number: "05", title: "DIGITAL", accent: "FOOTPRINT", category: "Social Media & Online Identity", description: "Ontdek wat er gebeurt met de informatie die je online deelt.", available: true }, { number: "06", title: "TECH", accent: "BUILDER", category: "Computers & Hardware", description: "Leer hoe computers werken door hun onderdelen te verkennen.", available: false }, { number: "07", title: "NETWORK", accent: "RESCUE", category: "Networks & Internet", description: "Herstel een digitaal netwerk en ontdek hoe computers communiceren.", available: false }, { number: "08", title: "LOGIC", accent: "QUEST", category: "Programming & Logical Thinking", description: "Los puzzels op, stuur robots aan en leer de basis van programmeren.", available: false }]

function Select({ onBack, onNext }: { onBack: () => void; onNext: (game: string) => void }) { return <section className="scene"><button className="corner-back" onClick={onBack}><ArrowLeft /> MENU</button><div className="scene-title"><div className="season">KIES JE MISSIE</div><h2>SELECT <span>GAME</span></h2><p>Kies je digitale arena.</p></div><div className="game-machines">{games.map((game) => <button key={game.number} className={game.available ? "machine playable" : "machine locked"} disabled={!game.available} onClick={game.available ? () => onNext(game.number) : undefined}><div className="machine-screen">{game.available ? <Zap /> : <Lock />}<strong>{game.title}<br/>{game.accent}</strong><small>{game.available ? "AVAILABLE" : "COMING SOON"}</small><em>{game.category}</em><p>{game.description}</p></div><div className="machine-base"><span>{game.number}</span><b>{game.available ? "START GAME" : "LOCKED"}</b>{game.available && <Play />}</div></button>)}</div></section> }

function Modes({ onBack, onRace, onAdventure, onPractice, onMonsters }: { onBack: () => void; onRace: () => void; onAdventure: () => void; onPractice: () => void; onMonsters: () => void }) { return <section className="scene"><button className="corner-back" onClick={onBack}><ArrowLeft /> GAMES</button><div className="scene-title"><div className="season">TYPE BATTLE · SELECT MODE</div><h2>CHOOSE YOUR <span>FIGHT</span></h2></div><div className="mode-grid four"><button className="mode-card featured" onClick={onRace}><span className="mode-number">01</span><div className="mode-art race-art">⚡</div><h3>RACE RUSH</h3><p>Race tegen bots of met tot 30 spelers online.</p><b>PLAY NOW <Play /></b></button><button className="mode-card adventure-card" onClick={onAdventure}><span className="mode-number">02</span><div className="mode-art blitz-art">100</div><h3>TYPING ADVENTURE</h3><p>Verken de map, unlock levels en verdien medals.</p><b>EXPLORE MAP <Play /></b></button><button className="mode-card" onClick={onPractice}><span className="mode-number">03</span><div className="mode-art practice-art">∞</div><h3>PRACTICE</h3><p>Oefen woorden of zinnen in je eigen tempo.</p><b>START TRAINING <Play /></b></button><button className="mode-card" onClick={onMonsters}><span className="mode-number">04</span><div className="mode-art monster-art">👾</div><h3>MONSTER DEFENSE</h3><p>Verdedig je kasteel: typ woorden om monsters te verslaan.</p><b>DEFEND <Play /></b></button></div></section> }

function SettingsPanel({ profile, setProfile, sound, music, setSound, setMusic, onBack, onAccount }: { profile: Profile; setProfile: (p: Profile) => void; sound: boolean; music: boolean; setSound: (v: boolean) => void; setMusic: (v: boolean) => void; onBack: () => void; onAccount: () => void }) {
  const account = useAccount()
  const [confirm, setConfirm] = useState(false)
  return (
    <section className="overlay-scene">
      <button className="corner-back" onClick={onBack}><ArrowLeft /> MENU</button>
      <div className="settings-game-panel">
        <div className="season">SYSTEM CONFIG</div>
        <h2>GAME <span>SETTINGS</span></h2>
        {account.status === "user" ? (
          <div className="setting-account">
            <span>INGELOGD ALS <b>{account.username}</b></span>
            {confirm ? (
              <span className="setting-account-confirm">
                Zeker weten?
                <button className="on" onClick={() => { setConfirm(false); void account.logout() }}>JA, UITLOGGEN</button>
                <button onClick={() => setConfirm(false)}>NEE</button>
              </span>
            ) : (
              <button onClick={() => setConfirm(true)}><LogOut /> UITLOGGEN</button>
            )}
          </div>
        ) : (
          <>
            <label>SPELERSNAAM (GAST)<input value={profile.name} maxLength={16} autoComplete="off" onChange={(e) => setProfile({ ...profile, name: e.target.value.slice(0, 16) })} /></label>
            {account.configured && <div className="setting-account"><span>Speel je als gast. Je voortgang blijft alleen op dit apparaat.</span><button onClick={onAccount}><LogIn /> INLOGGEN</button></div>}
          </>
        )}
        <div className="setting-toggle"><span>GELUIDSEFFECTEN</span><button onClick={() => setSound(!sound)} className={sound ? "on" : ""} aria-pressed={sound}>{sound ? "AAN" : "UIT"}</button></div>
        <div className="setting-toggle"><span>MUZIEK OP DE HOMEPAGINA</span><button onClick={() => setMusic(!music)} className={music ? "on" : ""} aria-pressed={music}>{music ? "AAN" : "UIT"}</button></div>
        <p className="account-hint">Muziek in Race Rush zet je aan of uit met de muziekknop in de race zelf.</p>
      </div>
    </section>
  )
}
