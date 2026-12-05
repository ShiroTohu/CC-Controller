import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { IconCheck, IconX } from '@tabler/icons-react'
import { CopyInput } from './CopyInput'
import {
  defaultInstallerServer,
  gpsSetupCommand,
  gpsTerminalSetupCommand
} from '../lib/installerCommand'
import { getApiServer } from '../lib/apiServer'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { gpsHostPoint, gpsOffsets, gpsRoleName } from '../lib/gpsLayout'
import type { GPSRole, GPSRotation } from '../lib/gpsLayout'
import type { ComputerData } from '../lib/worldState'
import { GpsLayoutPreview } from './GpsLayoutPreview'
import { GpsRotationPanel } from './GpsRotationPanel'

const roles = Object.keys(gpsOffsets) as GPSRole[]
type HostKey = { key: string; expires_at: number; layout: string }

export function GpsSetupModal({
  worldId,
  dimension,
  computers = [],
  ownerId,
  onClose
}: {
  worldName: string
  worldId?: number
  dimension: string
  computers?: ComputerData[]
  ownerId?: number
  onClose: () => void
}): React.JSX.Element {
  const pointerOutside = useRef(false)
  const request = useAuthRequest()
  const [step, setStep] = useState(0)
  const [role, setRole] = useState<GPSRole>('center')
  const rotation: GPSRotation = 0
  const [setupId, setSetupId] = useState<string>()
  const names = Object.fromEntries(roles.map((r) => [r, gpsRoleName(r, rotation)])) as Record<
    GPSRole,
    string
  >
  const [server, setServer] = useState(
    () =>
      getApiServer() ||
      import.meta.env.VITE_CONTROLLER_API_URL ||
      defaultInstallerServer(window.location.href, import.meta.env.DEV)
  )
  const [keys, setKeys] = useState<Partial<Record<GPSRole, HostKey>>>({})
  const [now, setNow] = useState(Date.now())
  const layout = `${worldId}:${dimension}:${server}:${rotation}`
  const point = computers.find(
    (c) =>
      c.type === 'gps' &&
      c.gps_setup_id === setupId &&
      !!setupId &&
      (ownerId === undefined || c.owner_id === ownerId) &&
      c.gps_role === 'center'
  )?.gps_center
  let error = '',
    command = ''
  try {
    command = gpsTerminalSetupCommand(server)
  } catch (e) {
    error = e instanceof Error ? e.message : 'Check the center coordinates.'
  }
  const matches = (r: GPSRole): ComputerData | undefined => {
    if (!point || !setupId) return undefined
    return computers.find(
      (c) =>
        c.type === 'gps' &&
        c.gps_setup_id === setupId &&
        (ownerId === undefined || c.owner_id === ownerId) &&
        c.gps_role === r
    )
  }
  const assigned = (r: GPSRole): boolean => {
    const c = matches(r)
    return (
      !!c &&
      !!point &&
      c.gps_role === r &&
      c.gps_center?.x === point.x &&
      c.gps_center?.y === point.y &&
      c.gps_center?.z === point.z
    )
  }
  const connected = (r: GPSRole): boolean => assigned(r) && !!matches(r)?.online
  const ready = roles.filter(connected).length
  const connectedRoles = roles.filter(connected)
  useEffect(() => {
    if (step !== 0 || !connectedRoles.includes(role)) return
    const next = roles.find((r) => !connectedRoles.includes(r))
    if (next) setRole(next)
    else setStep(1)
  }, [step, role, connectedRoles.join(',')])
  const key = keys[role]
  const validKey = key?.layout === layout && key.expires_at * 1000 > now ? key : undefined
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const generate = (): void => {
    const target = role,
      stamp = layout
    void request.run(async () => {
      const issued = await api<{ key: string; expires_at: number; gps_setup_id: string }>(
        '/enrollment-keys',
        'POST',
        {
          world_id: worldId,
          dimension,
          gps_role: target,
          gps_rotation: rotation,
          gps_setup_id: setupId
        }
      )
      if (request.active()) {
        setSetupId(issued.gps_setup_id)
        setKeys((current) => ({ ...current, [target]: { ...issued, layout: stamp } }))
      }
    })
  }
  const linkExisting = (): void => {
    const host = matches(role)
    if (!host || !point) return
    void request.run(async () => {
      const query = new URLSearchParams({ world_id: String(worldId), dimension })
      await api(`/computers/${host.id}/gps-layout?${query}`, 'POST', { center: point, role })
    })
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="enrollment-modal-overlay" />
        <Dialog.Content
          className="enrollment-modal gps-setup-modal gps-guided-setup"
          aria-describedby={undefined}
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          onPointerDownOutside={() => {
            pointerOutside.current = true
          }}
          onEscapeKeyDown={() => {
            pointerOutside.current = false
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            if (!pointerOutside.current)
              document.querySelector<HTMLButtonElement>('[data-explorer-add-trigger]')?.focus()
          }}
        >
          <header>
            <Dialog.Title>GPS setup</Dialog.Title>
            <Dialog.Close aria-label="Close GPS setup">
              <IconX size={18} />
            </Dialog.Close>
          </header>
          <nav className="gps-setup-steps" aria-label="GPS setup steps">
            {['Connect', 'Rotation', 'Test'].map((label, i) => (
              <button
                key={label}
                type="button"
                aria-current={step === i ? 'step' : undefined}
                disabled={
                  (i === 1 && ready !== 4) ||
                  (i === 2 &&
                    (ready !== 4 ||
                      !computers
                        .filter((c) => c.gps_setup_id === setupId && !!setupId)
                        .every((c) => (c.gps_revision || 0) > 0 && !c.gps_pending)))
                }
                onClick={() => setStep(i)}
              >
                {i + 1}. {label}
              </button>
            ))}
          </nav>
          {step === 1 && matches('center') && (
            <GpsRotationPanel
              computer={matches('center')!}
              computers={computers}
              worldId={worldId}
              dimension={dimension}
              ownerId={ownerId}
              onConfirmed={() => setStep(2)}
            />
          )}
          {step === 0 && (
            <section aria-label="Connect GPS hosts">
              <GpsLayoutPreview
                rotation={rotation}
                center={point}
                role={role}
                connectedRoles={connectedRoles}
              />
              <div className="gps-host-roles" role="group" aria-label="GPS host role">
                {roles.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={role === r}
                    disabled={r !== 'center' && !point}
                    onClick={() => setRole(r)}
                  >
                    {connected(r) && <IconCheck size={14} aria-hidden="true" />}
                    {names[r]}
                  </button>
                ))}
              </div>
              <h3>{names[role]} computer</h3>
              <p>
                {error
                  ? error
                  : (() => {
                      if (!point) return 'Enter the center coordinates on this computer’s terminal.'
                      const p = gpsHostPoint(point, role, rotation)
                      return `Place at ${p.x}, ${p.y}, ${p.z}.`
                    })()}
              </p>
              {connected(role) ? (
                <p className="gps-host-ready" role="status">
                  <IconCheck size={18} /> Connected
                </p>
              ) : (
                <>
                  {matches(role) && !assigned(role) ? (
                    <button type="button" disabled={request.pending} onClick={linkExisting}>
                      Use this existing GPS computer
                    </button>
                  ) : (
                    <>
                      <CopyInput label="Run on this computer" value={command} />
                      <p>
                        Paste into its shell, then enter this computer’s key. Only the center asks
                        for coordinates.
                      </p>
                      {validKey ? (
                        <CopyInput
                          label={`GPS ${names[role]} enrollment key`}
                          value={validKey.key}
                          expiresAt={validKey.expires_at * 1000}
                        />
                      ) : (
                        <button
                          type="button"
                          disabled={request.pending || !worldId || !!error}
                          onClick={generate}
                        >
                          {request.pending ? 'Generating…' : 'Generate key for this computer'}
                        </button>
                      )}
                    </>
                  )}
                  <p className="gps-host-waiting" role="status">
                    {assigned(role)
                      ? 'Enrolled · waiting for this computer to start…'
                      : 'Waiting for this computer…'}
                  </p>
                </>
              )}
              <p className="gps-setup-progress" role="status">
                {ready} of 4 computers connected
              </p>
              <div className="enrollment-modal-actions">
                <button type="button" onClick={() => setStep(0)}>
                  Back
                </button>
                <button
                  type="button"
                  disabled={!connected(role)}
                  onClick={() => {
                    const next = roles.find((r) => !connected(r))
                    if (next) setRole(next)
                    else setStep(1)
                  }}
                >
                  {ready === 4 ? 'Verify rotation' : 'Next computer'}
                </button>
              </div>
            </section>
          )}
          {step === 2 && (
            <section aria-label="Test GPS">
              <h3>Check the signal</h3>
              <p>On a modem-equipped turtle, press Q to exit the controller and run:</p>
              <CopyInput label="GPS test command" value="gps locate" />
              <p>
                You should see X/Y/Z. Run <code>reboot</code> to return to the controller.
              </p>
              <small>
                GPS finds position, not facing. It does not change saved turtle coordinates.
              </small>
              <div className="enrollment-modal-actions">
                <Dialog.Close>Done</Dialog.Close>
              </div>
            </section>
          )}
          {request.error && <p role="alert">{request.error}</p>}
          <details className="gps-setup-help">
            <summary>Connection settings & help</summary>
            <label>
              Controller API address
              <input
                aria-label="GPS setup API address"
                value={server}
                onChange={(e) => setServer(e.target.value)}
                spellCheck={false}
              />
            </label>
            <small>
              Use an address Minecraft can reach. On another machine, use the API server’s LAN
              address—not localhost.
            </small>
            <p>No signal? Check modem range, loaded chunks, running hosts, and exact placement.</p>
            <p>
              Existing host and startup files are preserved. A different layout? Use the generic
              wizard to enter individual coordinates.
            </p>
            <CopyInput
              label="GPS setup wizard command"
              value={(() => {
                try {
                  return gpsSetupCommand(server)
                } catch {
                  return ''
                }
              })()}
            />
            <a href="https://tweaked.cc/guide/gps_setup.html" target="_blank" rel="noreferrer">
              Full CC:Tweaked guide
            </a>
          </details>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
