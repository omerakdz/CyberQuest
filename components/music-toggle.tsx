"use client"

import { useEffect, useState } from "react"
import { Music2, VolumeX } from "lucide-react"
import { getRaceMusic, setRaceMusic } from "@/lib/race-audio"

/** Race Rush music switch. Separate from the home music setting. */
export function RaceMusicToggle() {
  const [on, setOn] = useState(true)
  useEffect(() => { setOn(getRaceMusic()) }, [])
  return (
    <button
      type="button"
      className={on ? "music-toggle on" : "music-toggle"}
      aria-pressed={on}
      aria-label={on ? "Racemuziek uitzetten" : "Racemuziek aanzetten"}
      title={on ? "Racemuziek staat AAN" : "Racemuziek staat UIT"}
      onClick={() => { setRaceMusic(!on); setOn(!on) }}
    >
      {on ? <Music2 /> : <VolumeX />}
      <span>MUZIEK {on ? "AAN" : "UIT"}</span>
    </button>
  )
}
