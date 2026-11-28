import type { ComputerData } from './worldState'

export function formatGameTime(hours: number): string {
  const minutes = Math.floor(hours * 60) % 1440
  const hour = Math.floor(minutes / 60)
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour >= 12 ? 'pm' : 'am'}`
}

/** Keep one randomly chosen, fresh turtle until it becomes unavailable. */
export function chooseClockSource(
  computers: ComputerData[],
  currentId: number | null,
  now: number,
  random: () => number = Math.random
): ComputerData | null {
  const candidates = computers.filter(
    (computer) =>
      computer.type === 'turtle' &&
      computer.online &&
      typeof computer.game_time === 'number' &&
      Number.isFinite(computer.game_time) &&
      computer.game_time >= 0 &&
      computer.game_time < 24 &&
      typeof computer.game_time_observed_at === 'number' &&
      computer.game_time_observed_at <= now + 5000 &&
      now - computer.game_time_observed_at <= 30000
  )
  if (!candidates.length) return null
  return (
    candidates.find((computer) => computer.id === currentId) ||
    candidates[Math.floor(random() * candidates.length)] ||
    null
  )
}
