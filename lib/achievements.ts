// Badges awarded by the database (see _apply_progress in the accounts migration).
export type Achievement = { id: string; icon: string; title: string; description: string }

export const ACHIEVEMENTS: Achievement[] = [
  { id: "first-game", icon: "🎮", title: "Eerste missie", description: "Speel je eerste game." },
  { id: "first-win", icon: "🏅", title: "Eerste overwinning", description: "Win of voltooi een game." },
  { id: "games-10", icon: "🔟", title: "Op dreef", description: "Speel 10 games." },
  { id: "games-50", icon: "🚀", title: "Doorzetter", description: "Speel 50 games." },
  { id: "games-200", icon: "🌌", title: "Legende", description: "Speel 200 games." },
  { id: "online-winner", icon: "🏁", title: "Racekampioen", description: "Win een online race." },
  { id: "online-champion", icon: "👑", title: "Koning van de baan", description: "Win 5 online races." },
  { id: "wpm-30", icon: "⌨️", title: "Snelle vingers", description: "Typ 30 woorden per minuut." },
  { id: "wpm-50", icon: "⚡", title: "Bliksemtypist", description: "Typ 50 woorden per minuut." },
  { id: "monster-wave-10", icon: "🐉", title: "Kasteelheld", description: "Haal wave 10 in Monster Defense." },
  { id: "gold-10", icon: "🥇", title: "Goudzoeker", description: "Verdien 10 gouden medailles in Typing Adventure." },
  { id: "stars-10", icon: "⭐", title: "Sterrenverzamelaar", description: "Haal 10 levels met 3 sterren." },
  { id: "streak-3", icon: "🔥", title: "Drie dagen vuur", description: "Speel 3 dagen achter elkaar." },
  { id: "streak-7", icon: "📅", title: "Weekheld", description: "Speel 7 dagen achter elkaar." },
  { id: "level-5", icon: "🎖️", title: "Level 5", description: "Bereik level 5." },
  { id: "level-10", icon: "💎", title: "Level 10", description: "Bereik level 10." },
  { id: "words-500", icon: "📚", title: "Woordenkoning", description: "Typ 500 woorden." },
]

export function achievementById(id: string) {
  return ACHIEVEMENTS.find((achievement) => achievement.id === id)
}

export const AVATARS = [
  { id: "robot", emoji: "🤖", color: "#38ddff" },
  { id: "fox", emoji: "🦊", color: "#ff8a3d" },
  { id: "cat", emoji: "🐱", color: "#ffc84a" },
  { id: "panda", emoji: "🐼", color: "#e8eef7" },
  { id: "rocket", emoji: "🚀", color: "#a875ff" },
  { id: "dragon", emoji: "🐲", color: "#2be7a0" },
  { id: "unicorn", emoji: "🦄", color: "#ff648d" },
  { id: "alien", emoji: "👾", color: "#6ea8ff" },
  { id: "owl", emoji: "🦉", color: "#c9a26b" },
  { id: "star", emoji: "🌟", color: "#ffe066" },
]

export function avatarById(id: string | undefined) {
  return AVATARS.find((avatar) => avatar.id === id) ?? AVATARS[0]
}

export const GAME_NAMES: Record<string, string> = {
  "race-online": "Race Rush online",
  "race-solo": "Race Rush solo",
  adventure: "Typing Adventure",
  practice: "Practice",
  monsters: "Monster Defense",
  "detective:phishing": "Phishing Hunter",
  "detective:crime": "Digital Crime Scene",
  "detective:password": "Password Breaker",
  "fact:news": "News Detective",
  "fact:picture": "Picture Perfect",
  "fact:frenzy": "Fact Check Frenzy",
  "lab:trainer": "AI Trainer",
  "lab:human": "AI or Human?",
  "lab:robot": "Robot Programmer",
  "footprint:tracker": "Footprint Tracker",
  "footprint:privacy": "Privacy Protector",
  "footprint:viral": "Viral or Private",
}
