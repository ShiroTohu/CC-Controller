import type { ComputerData } from './worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

export function formatGameTime(hours: number): string {
  const minutes = Math.floor(hours * 60) % 1440
  const hour = Math.floor(minutes / 60)
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour >= 12 ? 'pm' : 'am'}`
}

/** Use only fresh, authorized telemetry. Do not assume normal Minecraft tick speed. */
export function currentGameTime(
  computers: ComputerData[],
  status: StreamStatus,
  now: number
): string | null {
  if (status !== 'live') return null
  const source = computers
    .filter(
      (computer) =>
        computer.online &&
        typeof computer.game_time === 'number' &&
        Number.isFinite(computer.game_time) &&
        computer.game_time >= 0 &&
        computer.game_time < 24 &&
        typeof computer.game_time_observed_at === 'number' &&
        computer.game_time_observed_at <= now + 5000 &&
        now - computer.game_time_observed_at <= 30000
    )
    .sort((a, b) => b.game_time_observed_at! - a.game_time_observed_at! || a.id - b.id)[0]
  return source ? formatGameTime(source.game_time!) : null
}
