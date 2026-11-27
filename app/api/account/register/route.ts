import { createClient } from "@supabase/supabase-js"
import { NextResponse } from "next/server"
import { usernameToEmail, validatePassword, validateUsername } from "@/lib/account"

// Creates an account with only a username and a password. Runs on the server
// because it needs the secret service key; that key never reaches the browser.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Best-effort protection against one device creating many accounts quickly.
const attempts = new Map<string, number[]>()
const WINDOW_MS = 10 * 60 * 1000
const MAX_PER_WINDOW = 10

function tooMany(ip: string) {
  const now = Date.now()
  const recent = (attempts.get(ip) ?? []).filter((time) => now - time < WINDOW_MS)
  recent.push(now)
  attempts.set(ip, recent)
  if (attempts.size > 5000) attempts.clear()
  return recent.length > MAX_PER_WINDOW
}

function fail(status: number, error: string, message?: string) {
  return NextResponse.json({ error, message }, { status })
}

export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY
  if (!url || !serviceKey) return fail(503, "NOT_CONFIGURED")

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown"
  if (tooMany(ip)) return fail(429, "RATE_LIMITED")

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return fail(400, "INVALID_USERNAME")
  }
  const username = typeof (body as { username?: unknown })?.username === "string" ? (body as { username: string }).username.trim() : ""
  const password = typeof (body as { password?: unknown })?.password === "string" ? (body as { password: string }).password : ""

  const usernameProblem = validateUsername(username)
  if (usernameProblem) return fail(400, "INVALID_USERNAME", usernameProblem)
  const passwordProblem = validatePassword(password)
  if (passwordProblem) return fail(400, "INVALID_PASSWORD", passwordProblem)

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    const { data: existing, error: lookupError } = await admin
      .from("profiles")
      .select("user_id")
      .ilike("username", username.replace(/[\\%_]/g, (c) => `\\${c}`))
      .limit(1)
    if (lookupError) {
      console.error("[register] profile lookup failed", lookupError)
      const missing = lookupError.code === "PGRST205" || lookupError.code === "42P01"
      const unreachable = /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(`${lookupError.message} ${lookupError.details}`)
      return fail(unreachable ? 502 : 500, missing ? "MIGRATION_MISSING" : unreachable ? "NETWORK" : "SERVER")
    }
    if (existing && existing.length > 0) return fail(409, "USERNAME_TAKEN")

    const { error } = await admin.auth.admin.createUser({
      email: usernameToEmail(username),
      password,
      email_confirm: true,
      user_metadata: { username },
    })
    if (error) {
      const text = `${error.code ?? ""} ${error.message ?? ""}`.toLowerCase()
      if (text.includes("already") || text.includes("exists") || text.includes("username_taken")) return fail(409, "USERNAME_TAKEN")
      if (text.includes("password")) return fail(400, "INVALID_PASSWORD")
      console.error("[register] createUser failed", error)
      return fail(500, "SERVER")
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("[register] unexpected error", error)
    return fail(500, "SERVER")
  }
}
