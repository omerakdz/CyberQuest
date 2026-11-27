// Username + password accounts on top of Supabase Auth.
//
// Supabase Auth needs an e-mail address, but children should not have to give
// one. The username is therefore mapped to an internal address
// "<username>@<ACCOUNT_EMAIL_DOMAIN>". It is never shown and never mailed.
// Supabase stores the password as a bcrypt hash; it is never kept in plain text.

import { createClient } from "@/lib/supabase/client"
import { AppError, friendlyText, withTimeout } from "@/lib/errors"

export const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,20}$/
export const MIN_PASSWORD = 6
export const MAX_PASSWORD = 72 // bcrypt only uses the first 72 bytes

export const ACCOUNT_EMAIL_DOMAIN = process.env.NEXT_PUBLIC_ACCOUNT_EMAIL_DOMAIN || "spelers.cyberquest.app"

export function usernameToEmail(username: string) {
  return `${username.trim().toLowerCase()}@${ACCOUNT_EMAIL_DOMAIN}`
}

export function validateUsername(username: string): string | null {
  const value = username.trim()
  if (value.length < 3) return "Je gebruikersnaam moet minstens 3 tekens hebben."
  if (value.length > 20) return "Je gebruikersnaam mag maximaal 20 tekens hebben."
  if (!USERNAME_PATTERN.test(value)) return "Gebruik alleen letters, cijfers, - of _ (geen spaties)."
  return null
}

export function validatePassword(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `Je wachtwoord moet minstens ${MIN_PASSWORD} tekens hebben.`
  if (new TextEncoder().encode(password).length > MAX_PASSWORD) return "Je wachtwoord is te lang."
  return null
}

export async function loginAccount(username: string, password: string) {
  const problem = validateUsername(username)
  if (problem) throw new AppError("INVALID_LOGIN", friendlyText("INVALID_LOGIN"))
  const client = createClient()
  const { data, error } = await withTimeout(
    client.auth.signInWithPassword({ email: usernameToEmail(username), password }),
    15000,
    "login",
  )
  if (error) throw error
  if (!data.user) throw new AppError("INVALID_LOGIN", friendlyText("INVALID_LOGIN"))
  return data.user
}

export async function registerAccount(username: string, password: string) {
  const usernameProblem = validateUsername(username)
  if (usernameProblem) throw new AppError("INVALID_USERNAME", usernameProblem)
  const passwordProblem = validatePassword(password)
  if (passwordProblem) throw new AppError("INVALID_PASSWORD", passwordProblem)
  const clean = username.trim()

  // Preferred path: the server creates the account (no e-mail confirmation needed).
  const response = await withTimeout(fetch("/api/account/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: clean, password }),
  }), 15000, "register")

  if (response.status === 503) {
    // The server has no service key: fall back to a normal sign-up. This needs
    // "Confirm email" to be switched off in Supabase Auth.
    const client = createClient()
    const { data, error } = await withTimeout(client.auth.signUp({
      email: usernameToEmail(clean),
      password,
      options: { data: { username: clean } },
    }), 15000, "signup")
    if (error) throw error
    // Supabase hides existing accounts on sign-up by returning a user without identities.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new AppError("USERNAME_TAKEN", friendlyText("USERNAME_TAKEN"))
    }
    if (!data.session) {
      throw new AppError("REGISTRATION_DISABLED", "Je account is gemaakt, maar de beheerder moet 'Confirm email' uitzetten in Supabase voordat je kunt inloggen.")
    }
    return data.user
  }

  let body: { error?: string; message?: string } = {}
  try { body = await response.json() } catch { /* empty body */ }
  if (!response.ok) {
    const code = typeof body.error === "string" ? body.error : response.status === 429 ? "RATE_LIMITED" : "SERVER"
    throw new AppError(code, typeof body.message === "string" && body.message ? body.message : friendlyText(code as never) ?? friendlyText("SERVER"))
  }
  return loginAccount(clean, password)
}

export async function logoutAccount() {
  const client = createClient()
  // "local" only ends the session in this browser; it also works offline.
  const { error } = await client.auth.signOut({ scope: "local" })
  if (error) throw error
}
