import { useContext, useEffect, useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import { chooseClockSource, formatGameTime } from '../lib/gameTime'
import { deviceName } from '../lib/devicePresentation'

export function ViewportClock({
  computers,
  status,
  onSelectTurtle,
  onGameTimeChange
}: {
  computers: ComputerData[]
  status: StreamStatus
  onSelectTurtle?: (computer: ComputerData) => void
  onGameTimeChange?: (hours: number | null) => void
}): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  const [now, setNow] = useState(Date.now())
  const [sourceId, setSourceId] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancelClose = (): void => clearTimeout(closeTimer.current)
  const scheduleClose = (): void => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      if (
        document.activeElement !== trigger.current &&
        !content.current?.contains(document.activeElement)
      )
        setOpen(false)
    }, 200)
  }
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(timer)
      clearTimeout(closeTimer.current)
    }
  }, [])
  useEffect(() => {
    if (status === 'live')
      setSourceId((current) => chooseClockSource(computers, current, now)?.id ?? null)
  }, [computers, status, now])
  const source =
    status === 'live'
      ? computers.find(
          (computer) =>
            computer.id === sourceId &&
            chooseClockSource([computer], sourceId, now)?.id === sourceId
        )
      : undefined
  const hours = source?.game_time ?? null
  const time = hours === null ? null : formatGameTime(hours)
  useEffect(() => onGameTimeChange?.(hours), [hours, onGameTimeChange])
  const hasLink = !!source && !!onSelectTurtle
  useEffect(() => {
    if (!hasLink) setOpen(false)
  }, [hasLink])
  return (
    <Popover.Root open={open && hasLink} onOpenChange={(value) => setOpen(value && hasLink)}>
      <Popover.Trigger asChild>
        <button
          type="button"
          ref={trigger}
          className="viewport-clock"
          disabled={!hasLink}
          aria-label={time ? `In-game time: ${time}` : 'In-game time unavailable'}
          onPointerEnter={() => {
            cancelClose()
            setOpen(hasLink)
          }}
          onPointerLeave={scheduleClose}
          onFocus={() => {
            cancelClose()
            setOpen(hasLink)
          }}
          onBlur={scheduleClose}
          onKeyDown={(event) => {
            if (open && event.key === 'Tab' && !event.shiftKey) {
              const link = content.current?.querySelector('a')
              if (link) {
                event.preventDefault()
                link.focus()
              }
            }
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault()
            setOpen(hasLink)
          }}
        >
          <span className="viewport-clock-label">In-game time</span>
          <time>{time || '--:--'}</time>
        </button>
      </Popover.Trigger>
      <Popover.Portal container={fullscreenViewport}>
        <Popover.Content
          ref={content}
          className="clock-source-tooltip"
          aria-label="In-game clock source"
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={cancelClose}
          onPointerLeave={scheduleClose}
          onFocusCapture={cancelClose}
          onBlurCapture={scheduleClose}
          onKeyDown={(event) => {
            if (event.key === 'Tab' && event.shiftKey) {
              event.preventDefault()
              trigger.current?.focus()
            }
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {source && onSelectTurtle && (
            <>
              <span>Time turtle: </span>
              <a
                href="#device-explorer"
                onClick={(event) => {
                  event.preventDefault()
                  onSelectTurtle?.(source)
                  setOpen(false)
                }}
              >
                {deviceName(source)} (#{source.id})
              </a>
              <small>{'Reporting os.time("ingame")'}</small>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
