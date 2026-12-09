import { useContext, useEffect, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconCheck, IconChevronDown, IconWorld } from '@tabler/icons-react'
import { useStoredPreference } from '../hooks/useStoredPreference'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import { api } from '../lib/api'
import { isDimensionId } from '../lib/worldDimensions'
import grassBlock from '../assets/dimensions/grass-block.svg'
import netherite from '../assets/dimensions/netherite.svg'
import endStone from '../assets/dimensions/end-stone.svg'
import { DropdownSurface } from './DropdownSurface'

const standardDimensions = new Map<string, { name: string; icon: string }>([
  ['minecraft:overworld', { name: 'Overworld', icon: grassBlock }],
  ['minecraft:the_nether', { name: 'Nether', icon: netherite }],
  ['minecraft:the_end', { name: 'The End', icon: endStone }]
])

type Availability = Record<string, boolean>

function isCustomDimension(value: unknown): value is string {
  return isDimensionId(value) && !standardDimensions.has(value)
}

function readDimensions(raw: string | null): string[] {
  const value: unknown = JSON.parse(raw ?? '[]')
  return Array.isArray(value) ? value.filter(isCustomDimension) : []
}

function DimensionIcon({ dimension }: { dimension: string }): React.JSX.Element {
  const icon = standardDimensions.get(dimension)?.icon
  return icon
    ? <img className="viewport-dimension-icon" src={icon} alt="" />
    : <IconWorld className="viewport-dimension-icon" aria-hidden="true" />
}

export function ViewportDimensionDropdown({
  worldId,
  dimension,
  storageKey,
  enabled,
  onChange
}: {
  worldId: number
  dimension: string
  storageKey: string
  enabled: boolean
  onChange: (dimension: string) => void
}): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  const [open, setOpen] = useState(false)
  const [availability, setAvailability] = useState<Availability | null>(null)
  const [error, setError] = useState(false)
  const [remembered, remember] = useStoredPreference(storageKey, readDimensions)

  useEffect(() => {
    if (!enabled) {
      setOpen(false)
      return
    }
    if (!open) return
    const controller = new AbortController()
    void api<Availability>(
      `/auth/worlds/${worldId}/dimensions`, 'GET', undefined, undefined, controller.signal
    ).then((dimensions) => {
      if (controller.signal.aborted) return
      const discovered = Object.keys(dimensions).filter(isCustomDimension)
      if (discovered.length)
        remember((known) => [...new Set([...known, ...discovered])])
      setAvailability(dimensions)
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => controller.abort()
  }, [enabled, open, worldId, remember])

  const custom = [...new Set([dimension, ...remembered, ...Object.keys(availability ?? {})])]
    .filter(isCustomDimension).sort()
  const dimensions = [...standardDimensions.keys(), ...custom]
  const currentName = standardDimensions.get(dimension)?.name ?? dimension

  return (
    <DropdownMenu.Root
      open={open && enabled}
      onOpenChange={(next) => {
        if (next) {
          setAvailability(null)
          setError(false)
        }
        setOpen(next)
      }}
    >
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="viewport-dimension-trigger"
          disabled={!enabled}
          aria-label={`Dimension: ${currentName}`}
          title={currentName}
        >
          <DimensionIcon dimension={dimension} />
          <span>{currentName}</span>
          <IconChevronDown aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={fullscreenViewport}>
        <DropdownSurface
          className="explorer-view-menu viewport-dimensions-menu"
          align="start"
          collisionPadding={8}
          aria-label="Viewport dimensions"
        >
          {availability === null && (
            <DropdownMenu.Label className="viewport-dimensions-status" role="status">
              {error ? 'Could not load dimensions.' : 'Checking dimensions…'}
            </DropdownMenu.Label>
          )}
          <DropdownMenu.RadioGroup value={dimension} onValueChange={onChange}>
            {dimensions.map((id) => {
              const name = standardDimensions.get(id)?.name ?? id
              const available = availability?.[id] === true
              return (
                <DropdownMenu.RadioItem
                  className="explorer-view-option"
                  key={id}
                  value={id}
                  data-dimension={id}
                  disabled={!available}
                  aria-label={availability && !available ? `${name} (no turtles or blocks)` : name}
                  title={name}
                >
                  <DimensionIcon dimension={id} />
                  <span>{name}</span>
                  <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                    <IconCheck size={16} aria-hidden="true" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              )
            })}
          </DropdownMenu.RadioGroup>
        </DropdownSurface>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
