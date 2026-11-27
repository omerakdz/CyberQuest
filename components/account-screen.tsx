"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { ArrowLeft, Eye, EyeOff, LoaderCircle, LogIn, Sparkles, UserPlus } from "lucide-react"
import { useAccount } from "@/components/account-provider"
import { validatePassword, validateUsername } from "@/lib/account"
import { collectGuestLevels } from "@/lib/progress"
import { logError, userMessage } from "@/lib/errors"

type Mode = "login" | "register"

export function AccountScreen({ onBack, onDone, initialMode = "login" }: { onBack: () => void; onDone: () => void; initialMode?: Mode }) {
  const account = useAccount()
  const [mode, setMode] = useState<Mode>(initialMode)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [repeat, setRepeat] = useState("")
  const [show, setShow] = useState(false)
  const [importGuest, setImportGuest] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const busyRef = useRef(false)
  const guestLevels = mode === "register" ? collectGuestLevels().length : 0

  useEffect(() => { setError(""); setSuccess("") }, [mode])

  if (!account.configured) {
    return (
      <section className="overlay-scene">
        <button className="corner-back" onClick={onBack}><ArrowLeft /> MENU</button>
        <div className="account-panel">
          <div className="season">ACCOUNT</div>
          <h2>NOG NIET <span>BESCHIKBAAR</span></h2>
          <p className="account-hint">Accounts werken pas als de beheerder Supabase heeft ingesteld. Je kunt gewoon als gast spelen; je voortgang blijft dan op dit apparaat bewaard.</p>
        </div>
      </section>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busyRef.current) return
    setError("")
    const usernameProblem = mode === "register" ? validateUsername(username) : username.trim() ? null : "Vul je gebruikersnaam in."
    if (usernameProblem) { setError(usernameProblem); return }
    if (mode === "register") {
      const passwordProblem = validatePassword(password)
      if (passwordProblem) { setError(passwordProblem); return }
      if (password !== repeat) { setError("De twee wachtwoorden zijn niet hetzelfde."); return }
    } else if (!password) {
      setError("Vul je wachtwoord in.")
      return
    }
    busyRef.current = true
    setBusy(true)
    try {
      if (mode === "login") {
        await account.login(username, password)
        setSuccess(`Welkom terug, ${username.trim()}!`)
      } else {
        const { imported } = await account.register(username, password, importGuest && guestLevels > 0)
        setSuccess(imported > 0 ? `Account gemaakt! ${imported} levels zijn meegenomen.` : "Je account is klaar. Veel plezier!")
      }
      setPassword("")
      setRepeat("")
      setTimeout(onDone, 900)
    } catch (reason) {
      logError(mode === "login" ? "Inloggen" : "Registreren", reason)
      setError(userMessage(reason, mode === "login" ? "Inloggen lukte niet. Probeer het opnieuw." : "Account maken lukte niet. Probeer het opnieuw."))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <section className="overlay-scene">
      <button className="corner-back" onClick={onBack}><ArrowLeft /> MENU</button>
      <form className="account-panel" onSubmit={(event) => void submit(event)} noValidate>
        <div className="season"><Sparkles /> {mode === "login" ? "WELKOM TERUG" : "NIEUWE SPELER"}</div>
        <h2>{mode === "login" ? <>INLOG<span>GEN</span></> : <>ACCOUNT <span>MAKEN</span></>}</h2>
        <div className="account-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}><LogIn /> INLOGGEN</button>
          <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}><UserPlus /> NIEUW ACCOUNT</button>
        </div>

        <label>
          GEBRUIKERSNAAM
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value.replace(/\s/g, ""))}
            maxLength={20}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Bijvoorbeeld NovaRacer"
          />
        </label>
        {mode === "register" && <small className="account-hint">3 tot 20 tekens: letters, cijfers, - of _. Gebruik niet je echte achternaam.</small>}

        <label>
          WACHTWOORD
          <span className="account-password">
            <input
              type={show ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={72}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder="Minstens 6 tekens"
            />
            <button type="button" className="account-eye" onClick={() => setShow(!show)} aria-label={show ? "Wachtwoord verbergen" : "Wachtwoord tonen"}>{show ? <EyeOff /> : <Eye />}</button>
          </span>
        </label>

        {mode === "register" && (
          <>
            <label>
              HERHAAL WACHTWOORD
              <input type={show ? "text" : "password"} value={repeat} onChange={(event) => setRepeat(event.target.value)} maxLength={72} autoComplete="new-password" placeholder="Nog een keer hetzelfde" />
            </label>
            <small className="account-hint">Tip: kies een geheime zin die jij makkelijk onthoudt, bijvoorbeeld <b>blauwe-draak-7</b>. Vertel je wachtwoord aan niemand behalve je ouders of juf/meester.</small>
            {guestLevels > 0 && (
              <label className="account-check">
                <input type="checkbox" checked={importGuest} onChange={(event) => setImportGuest(event.target.checked)} />
                Neem mijn {guestLevels} gespeelde levels op dit apparaat mee naar mijn account
              </label>
            )}
          </>
        )}

        {error && <div className="race-room-error" role="alert">{error}</div>}
        {success && <div className="race-room-notice" role="status">{success}</div>}

        <button className="arcade-button primary account-submit" type="submit" disabled={busy}>
          {busy ? <LoaderCircle className="spin" /> : mode === "login" ? <LogIn /> : <UserPlus />}
          {mode === "login" ? "INLOGGEN" : "ACCOUNT MAKEN"}
        </button>
        {mode === "login" ? (
          <p className="account-hint">Nog geen account? <button type="button" className="account-link" onClick={() => setMode("register")}>Maak er gratis een</button>. Wachtwoord vergeten? Vraag je juf of meester om hulp.</p>
        ) : (
          <p className="account-hint">We vragen geen e-mailadres, telefoonnummer of echte naam. Sluit je de browser, dan word je automatisch uitgelogd.</p>
        )}
      </form>
    </section>
  )
}
