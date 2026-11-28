import { useEffect, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { currentGameTime } from '../lib/gameTime'

export function ViewportClock({
  computers,
  status
}: {
  computers: ComputerData[]
  status: StreamStatus
}): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const time = currentGameTime(computers, status, now)
  return (
    <time
      className="viewport-clock"
      aria-label={time ? `In-game time: ${time}` : 'In-game time unavailable'}
      title={
        time
          ? 'In-game time (last reported)'
          : 'Waiting for fresh in-game time from a connected device. Update the turtle controller if needed.'
      }
    >
      {time || '--:--'}
    </time>
  )
}
