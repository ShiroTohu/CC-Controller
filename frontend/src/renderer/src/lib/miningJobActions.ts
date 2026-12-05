export type MiningAction = 'pause' | 'resume' | 'cancel'

export const miningActionLabels: Record<MiningAction, string> = {
  pause: 'Pause',
  resume: 'Resume',
  cancel: 'Cancel'
}

export function canRemoveMiningJob(status: string): boolean {
  const state = status.toLowerCase()
  return state === 'completed' || state === 'cancelled'
}

export function commonMiningActions(jobs: readonly { status: string }[]): MiningAction[] {
  if (!jobs.length) return []
  const states = jobs.map(({ status }) => status.toLowerCase())
  const resumable = (state: string): boolean => state === 'paused' || state === 'servicing'
  const actions: MiningAction[] = []
  if (states.every((state) => state === 'running')) actions.push('pause')
  if (states.every(resumable)) actions.push('resume')
  if (states.every((state) => state === 'running' || resumable(state))) actions.push('cancel')
  return actions
}
