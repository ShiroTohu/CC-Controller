export type FuelEstimate = {
  state: 'estimating' | 'idle' | 'stale' | 'empty' | 'ready'
  seconds?: number
}

/** Selected-device history only: at most 62 one-second samples, using real receipt time. */
export class FuelBurnEstimator {
  private samples: { fuel: number; time: number }[] = []
  private lastDrop: number | null = null
  reset() {
    this.samples = []
    this.lastDrop = null
  }
  observe(fuel: number, time: number) {
    if (!Number.isFinite(fuel) || fuel < 0 || !Number.isFinite(time)) {
      this.reset()
      return
    }
    const last = this.samples[this.samples.length - 1]
    if (last && time <= last.time) return
    if (last && (fuel > last.fuel || time - last.time > 10000))
      this.reset() // Refuel or telemetry gap: collect a new rate.
    else if (last && fuel < last.fuel) {
      if (this.lastDrop === null || time - this.lastDrop > 10000) this.samples = [last]
      this.lastDrop = time
    }
    const previous = this.samples[this.samples.length - 1]
    const sample = { fuel, time }
    if (previous && Math.floor(previous.time / 1000) === Math.floor(time / 1000))
      this.samples[this.samples.length - 1] = sample
    else this.samples.push(sample)
    while (
      this.samples.length > 62 ||
      (this.samples.length > 1 && this.samples[1].time < time - 60000)
    )
      this.samples.shift()
  }
  estimate(now: number): FuelEstimate {
    const first = this.samples[0],
      last = this.samples[this.samples.length - 1]
    if (!last) return { state: 'estimating' }
    if (now - last.time > 10000) return { state: 'stale' }
    if (last.fuel === 0) return { state: 'empty', seconds: 0 }
    if (this.lastDrop === null) return { state: now - first.time >= 10000 ? 'idle' : 'estimating' }
    if (now - this.lastDrop > 10000) return { state: 'idle' }
    const elapsed = (last.time - first.time) / 1000,
      spent = first.fuel - last.fuel
    if (elapsed < 10 || spent <= 0) return { state: 'estimating' }
    return {
      state: 'ready',
      seconds: Math.max(0, (last.fuel * elapsed) / spent - Math.max(0, now - last.time) / 1000)
    }
  }
}

export function formatFuelTime(estimate: FuelEstimate): string {
  if (estimate.state === 'idle') return 'No recent fuel use'
  if (estimate.state === 'stale') return 'Waiting for telemetry'
  if (estimate.state === 'empty') return 'Out of fuel'
  if (estimate.state !== 'ready' || estimate.seconds === undefined) return 'Estimating…'
  const seconds = Math.ceil(estimate.seconds),
    minutes = Math.ceil(seconds / 60)
  if (seconds < 60) return `~${seconds} s`
  if (minutes < 60) return `~${minutes} min`
  if (minutes < 1440) return `~${Math.floor(minutes / 60)} h ${minutes % 60} min`
  return `~${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`
}
