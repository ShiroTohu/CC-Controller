import { IconRadar } from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { api, APIError } from '../lib/api'
import { hasGeoScanner } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'

export function TurtleGeoScanButton({
  computer,
  scope,
  live,
  canManage,
  manualPhase,
  scanInManual,
  reserved,
  notify
}: {
  computer: ComputerData
  scope: string
  live: boolean
  canManage: boolean
  manualPhase: 'off' | 'stopping' | 'active'
  scanInManual: () => Promise<{ radius: number }>
  reserved: boolean
  notify: (message: string) => void
}): React.JSX.Element {
  const request = useAuthRequest()
  const activity =
    manualPhase === 'active'
      ? !computer.geo_scan_in_manual && 'Update this turtle’s controller to scan during manual control.'
      : manualPhase === 'stopping'
        ? 'Wait for manual control to be ready.'
        : computer.program_status !== 'idle' && 'The turtle must be idle to scan.'
  const unavailable =
    !live || !computer.online
      ? 'The selected turtle must be online.'
      : !hasGeoScanner(computer)
        ? 'Equip a Geo Scanner on the selected turtle.'
        : !canManage
          ? 'Only the turtle owner or an organisation administrator can scan.'
          : !computer.geo_scan_control
            ? 'Update this turtle’s controller to enable manual Geo Scanner scans.'
            : reserved
              ? 'Finish or cancel the turtle’s Mine or Build before scanning.'
              : activity

  const scan = async (): Promise<void> => {
    try {
      const result =
        manualPhase === 'active'
          ? await scanInManual()
          : await api<{ radius: number }>(`/computers/${computer.id}/geo-scan?${scope}`, 'POST')
      if (request.active())
        notify(`Geo Scanner: ${result.radius}-block radius. Map updates as results upload.`)
    } catch (error) {
      if (!request.active()) return
      const message =
        error instanceof Error ? error.message : 'Geo Scanner could not complete the scan.'
      const wait = error instanceof APIError ? Number(error.retryAfter) : NaN
      notify(Number.isFinite(wait) && wait > 0 ? `${message}. Try again in ${wait}s.` : message)
    }
  }

  return (
    <button
      type="button"
      className="viewport-geo-scan"
      aria-label="Scan with Geo Scanner"
      title={
        request.pending
          ? 'Waiting for the current action or scanning…'
          : unavailable || 'Scan from the turtle’s position at the largest available radius'
      }
      aria-busy={request.pending}
      disabled={Boolean(unavailable) || request.pending}
      onClick={() => void request.run(scan)}
    >
      <IconRadar size={28} aria-hidden="true" />
    </button>
  )
}
