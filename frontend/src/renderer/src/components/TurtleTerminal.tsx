import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import type { ComputerData } from '../lib/worldState'

export type TurtleTerminalScope = {
  key: string
  ownerId: number
  worldId: number
  dimension: string
  live: boolean
}

type TerminalResult = {
  status: 'ok' | 'error' | 'timeout'
  output: string
  truncated: boolean
}
type TranscriptEntry = { command: string; output?: string; notice?: string }

export function TurtleTerminal({
  turtle,
  scope
}: {
  turtle?: ComputerData
  scope: TurtleTerminalScope
}): React.JSX.Element {
  const [line, setLine] = useState('')
  const [pending, setPending] = useState(false)
  const [entries, setEntries] = useState<TranscriptEntry[]>([])
  const request = useRef<AbortController | null>(null)
  const transcript = useRef<HTMLDivElement>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    const element = transcript.current
    if (element) element.scrollTop = element.scrollHeight
  }, [entries])
  const unavailable = !turtle
    ? 'Select one turtle to use Terminal.'
    : turtle.owner_id !== scope.ownerId
      ? 'Only the turtle owner can use Terminal.'
      : !scope.live || !turtle.online
        ? 'Turtle is offline.'
        : !turtle.terminal_control
          ? 'Update the turtle controller to use Terminal.'
          : !turtle.terminal_ready || turtle.program_status !== 'idle'
            ? 'Wait until the turtle is idle.'
            : ''

  const send = async (): Promise<void> => {
    const command = line.trim()
    if (!turtle || unavailable || !command || request.current) return
    const abort = new AbortController()
    request.current = abort
    setPending(true)
    setLine('')
    setEntries((previous) => [...previous.slice(-99), { command }])
    let result: TranscriptEntry = { command }
    try {
      const query = new URLSearchParams({ world_id: String(scope.worldId), dimension: scope.dimension })
      const { status, output, truncated } = await api<TerminalResult>(
        `/computers/${turtle.id}/terminal?${query}`, 'POST', { command }, undefined, abort.signal
      )
      const notice = status === 'timeout'
        ? 'Command stopped before completion.'
        : status === 'error'
          ? 'Command failed.'
          : output ? '' : 'Command completed.'
      result = {
        command,
        output,
        notice: [notice, truncated ? 'Output truncated.' : ''].filter(Boolean).join(' ')
      }
    } catch (error) {
      result.notice = error instanceof Error ? error.message : 'Could not run command.'
    } finally {
      if (!abort.signal.aborted) {
        setEntries((previous) => [...previous.slice(0, -1), result])
        request.current = null
        setPending(false)
      }
    }
  }

  return (
    <>
      <div ref={transcript} className="turtle-terminal-transcript" role="log" aria-label="Terminal output" tabIndex={0}>
        {entries.map(({ command, output, notice }, index) => (
          <div key={index}>
            <div className="turtle-terminal-line">&gt; {command}</div>
            {output && <pre>{output}</pre>}
            {notice && <div>{notice}</div>}
          </div>
        ))}
      </div>
      {(pending || unavailable) && <div role="status">{pending ? 'Running command…' : unavailable}</div>}
      <form className="turtle-terminal-command" onSubmit={(event) => { event.preventDefault(); void send() }}>
        <input
          type="text"
          aria-label="Turtle shell command"
          placeholder="Enter a ComputerCraft command"
          autoComplete="off"
          spellCheck={false}
          maxLength={512}
          readOnly={pending || !!unavailable}
          value={line}
          onChange={(event) => setLine(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }}
        />
        <button type="submit" disabled={pending || !!unavailable || !line.trim()}>Run</button>
      </form>
    </>
  )
}
