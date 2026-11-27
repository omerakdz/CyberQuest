// Central error handling. Every error that can reach a player goes through
// `userMessage`, so players never see "[object Object]", "undefined", "null"
// or raw technical text. Technical details are logged with `logError`.

export type ErrorKind = "network" | "timeout" | "auth" | "rate-limit" | "server" | "known" | "unknown"

export class AppError extends Error {
  code: string
  kind: ErrorKind
  cause?: unknown
  constructor(code: string, message: string, kind: ErrorKind = "known", cause?: unknown) {
    super(message)
    this.name = "AppError"
    this.code = code
    this.kind = kind
    this.cause = cause
  }
}

/** Friendly Dutch texts for codes raised by our database functions and API. */
const KNOWN: Record<string, string> = {
  ROOM_NOT_FOUND: "Deze roomcode bestaat niet. Controleer de code en probeer opnieuw.",
  ROOM_CLOSED: "Deze room is gesloten. Vraag de host om een nieuwe roomcode.",
  ROOM_ALREADY_STARTED: "Deze race is al begonnen. Wacht op de volgende race of vraag een nieuwe roomcode.",
  ROOM_NOT_WAITING: "Dit kan alleen in de lobby, voordat de race begint.",
  ROOM_NOT_RUNNING: "De race is al afgelopen.",
  ROOM_NOT_FINISHED: "De race is nog bezig.",
  ROOM_FULL: "Deze room zit vol (30 spelers). Vraag de host om een tweede room te openen.",
  ROOM_CODE_GENERATION_FAILED: "Er kon geen roomcode gemaakt worden. Probeer het nog een keer.",
  NEED_TWO_PLAYERS: "Er zijn minstens twee spelers nodig die online zijn om te starten.",
  HOST_ONLY: "Alleen de host van de room kan dit doen.",
  CANNOT_KICK_HOST: "De host kan niet uit de room verwijderd worden.",
  PLAYER_NOT_FOUND: "Je zit niet meer in deze room.",
  PLAYER_NOT_IN_ROOM: "Je zit niet meer in deze room.",
  PLAYER_NOT_IN_GAME: "Alleen spelers die meedoen kunnen antwoorden insturen.",
  PLAYER_ALREADY_FINISHED: "Jij bent al over de finish! Wacht even op de anderen.",
  ROUND_NOT_STARTED: "De ronde is nog niet begonnen. Wacht op GO!",
  ROUND_OUT_OF_SYNC: "De ronde is net veranderd. Typ het nieuwe woord.",
  ROUND_TIME_EXPIRED: "Te laat! De tijd voor deze ronde is voorbij.",
  ANSWER_ALREADY_SCORED: "Je antwoord voor deze ronde telt al mee.",
  GAME_FINISHED: "De race is afgelopen.",
  INVALID_PLAYER_NAME: "Kies een spelersnaam van 1 tot 24 tekens.",
  INVALID_ROOM_MODE: "Kies klasmodus of speelmodus.",
  AUTHENTICATION_REQUIRED: "Je sessie is verlopen. Herlaad de pagina en probeer opnieuw.",
  ACCOUNT_REQUIRED: "Log in om je voortgang op te slaan.",
  USERNAME_TAKEN: "Deze gebruikersnaam is al bezet. Kies een andere naam.",
  INVALID_USERNAME: "Een gebruikersnaam heeft 3 tot 20 letters, cijfers, - of _.",
  INVALID_PASSWORD: "Kies een wachtwoord van minstens 6 tekens.",
  INVALID_LOGIN: "Gebruikersnaam of wachtwoord klopt niet. Probeer het nog eens.",
  INVALID_AVATAR: "Deze avatar bestaat niet.",
  ALREADY_IMPORTED: "Je oude voortgang is al eerder overgezet.",
  RATE_LIMITED: "Even rustig aan! Probeer het over een minuutje opnieuw.",
  INVALID_RESULT: "Dit resultaat kon niet worden opgeslagen.",
  SUPABASE_NOT_CONFIGURED: "Online functies zijn nog niet ingesteld. Je kunt wel solo spelen.",
  ANONYMOUS_DISABLED: "Spelen als gast is uitgeschakeld. Log in of maak een account.",
  MIGRATION_MISSING: "De database is nog niet bijgewerkt. Vraag de beheerder om de SQL-migraties uit te voeren.",
  REGISTRATION_DISABLED: "Nieuwe accounts maken lukt nu niet. Vraag je juf of meester om hulp.",
  OFFLINE: "Je bent offline. Controleer je internetverbinding.",
  TIMEOUT: "De server reageert niet op tijd. Probeer het zo opnieuw.",
  NETWORK: "Geen verbinding met de server. Controleer je internet en probeer opnieuw.",
  SERVER: "Er ging iets mis op de server. Probeer het zo opnieuw.",
}

const GENERIC = "Oeps, er ging iets mis. Probeer het opnieuw."

/** Extracts all readable text out of whatever was thrown, for code matching and logs. */
export function describeError(error: unknown): string {
  if (error === null || error === undefined) return "(leeg)"
  if (typeof error === "string") return error
  if (typeof error === "number" || typeof error === "boolean") return String(error)
  if (typeof error === "object") {
    const record = error as Record<string, unknown>
    const parts: string[] = []
    for (const key of ["name", "code", "status", "message", "details", "hint", "error", "error_description", "msg"]) {
      const value = record[key]
      if (value === undefined || value === null || value === "") continue
      parts.push(`${key}=${typeof value === "string" ? value : safeJson(value)}`)
    }
    if (parts.length) return parts.join(" | ")
    return safeJson(error)
  }
  return String(error)
}

function safeJson(value: unknown) {
  try {
    const text = JSON.stringify(value)
    return text && text !== "{}" ? text : Object.prototype.toString.call(value)
  } catch {
    return Object.prototype.toString.call(value)
  }
}

function field(error: unknown, key: string): unknown {
  return error && typeof error === "object" ? (error as Record<string, unknown>)[key] : undefined
}

/** Finds our stable error code (e.g. ROOM_FULL) in any error shape. */
export function errorCode(error: unknown): string | null {
  if (error instanceof AppError) return error.code
  const text = describeError(error).toUpperCase()
  for (const code of Object.keys(KNOWN)) {
    if (text.includes(code)) return code
  }
  const status = Number(field(error, "status"))
  const name = String(field(error, "name") ?? "")
  const authCode = String(field(error, "code") ?? "")
  if (name === "AbortError" || name === "TimeoutError" || text.includes("TIMEOUT") || text.includes("TIMED OUT")) return "TIMEOUT"
  if (authCode === "invalid_credentials" || text.includes("INVALID LOGIN CREDENTIALS")) return "INVALID_LOGIN"
  if (authCode === "user_already_exists" || authCode === "email_exists" || text.includes("ALREADY REGISTERED")) return "USERNAME_TAKEN"
  if (authCode === "weak_password" || text.includes("PASSWORD SHOULD BE")) return "INVALID_PASSWORD"
  if (authCode === "anonymous_provider_disabled" || text.includes("ANONYMOUS SIGN-INS ARE DISABLED")) return "ANONYMOUS_DISABLED"
  if (authCode === "signup_disabled" || text.includes("SIGNUPS NOT ALLOWED")) return "REGISTRATION_DISABLED"
  if (status === 429 || authCode === "over_request_rate_limit" || text.includes("RATE LIMIT")) return "RATE_LIMITED"
  if (text.includes("PGRST202") || text.includes("PGRST205") || text.includes("SCHEMA CACHE") ||
      (text.includes("FUNCTION") && text.includes("DOES NOT EXIST")) || (text.includes("RELATION") && text.includes("DOES NOT EXIST"))) {
    return "MIGRATION_MISSING"
  }
  if (text.includes("JWT") || authCode === "session_not_found" || authCode === "refresh_token_not_found" || status === 401) return "AUTHENTICATION_REQUIRED"
  if (isNetworkText(text)) return typeof navigator !== "undefined" && navigator.onLine === false ? "OFFLINE" : "NETWORK"
  if (status >= 500) return "SERVER"
  return null
}

function isNetworkText(text: string) {
  return text.includes("FAILED TO FETCH") || text.includes("NETWORKERROR") || text.includes("NETWORK REQUEST FAILED") ||
    text.includes("LOAD FAILED") || text.includes("FETCH FAILED") || text.includes("ECONNREFUSED") || text.includes("ERR_INTERNET")
}

export function errorKind(error: unknown): ErrorKind {
  if (error instanceof AppError) return error.kind
  const code = errorCode(error)
  if (code === "TIMEOUT") return "timeout"
  if (code === "NETWORK" || code === "OFFLINE") return "network"
  if (code === "RATE_LIMITED") return "rate-limit"
  if (code === "AUTHENTICATION_REQUIRED") return "auth"
  if (code === "SERVER" || code === "MIGRATION_MISSING") return "server"
  return code ? "known" : "unknown"
}

/** True for temporary problems where trying again later can succeed. */
export function isRetryable(error: unknown) {
  const kind = errorKind(error)
  return kind === "network" || kind === "timeout" || kind === "rate-limit" || kind === "server"
}

/** The one function that turns any error into a short, friendly sentence. */
export function userMessage(error: unknown, fallback = GENERIC): string {
  const code = errorCode(error)
  if (code && KNOWN[code]) return KNOWN[code]
  if (error instanceof AppError && error.message) return error.message
  return fallback
}

/** Logs technical details for debugging without ever showing them to players. */
export function logError(context: string, error: unknown, extra?: Record<string, unknown>) {
  if (typeof console === "undefined") return
  console.error(`[CyberQuest] ${context}: ${describeError(error)}`, extra ?? "", error)
}

/** Rejects with a TIMEOUT error when a promise takes too long. */
export function withTimeout<P>(promise: P, ms: number, label = "request"): Promise<Awaited<P>> {
  return new Promise<Awaited<P>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AppError("TIMEOUT", KNOWN.TIMEOUT, "timeout", label)), ms)
    Promise.resolve(promise as PromiseLike<Awaited<P>>).then(
      (value) => { clearTimeout(timer); resolve(value) },
      (reason) => { clearTimeout(timer); reject(reason) },
    )
  })
}

export function friendlyText(code: keyof typeof KNOWN) {
  return KNOWN[code]
}
