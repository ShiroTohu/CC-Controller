import { useEffect, useId, useRef, useState } from 'react'
import type { Ref } from 'react'
import { IconCheck, IconCopy } from '@tabler/icons-react'

/** Read-only values have one consistent, keyboard-accessible copy affordance. */
export function CopyInput({
  label,
  value,
  inputRef,
  expiresAt,
  title
}: {
  label: string
  value: string
  inputRef?: Ref<HTMLInputElement>
  expiresAt?: number
  title?: string
}): React.JSX.Element {
  const id = useId()
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const mounted = useRef(false)
  const generation = useRef(0)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    generation.current++
    setMessage('')
    setCopied(false)
  }, [value])
  const copy = async (): Promise<void> => {
    const token = generation.current
    if (!value || (expiresAt !== undefined && expiresAt <= Date.now())) return
    try {
      await navigator.clipboard.writeText(value)
      if (mounted.current && token === generation.current) {
        setCopied(true)
        setMessage('Copied to clipboard.')
      }
    } catch {
      if (mounted.current && token === generation.current) {
        setCopied(false)
        setMessage('Clipboard unavailable. Select and copy the value manually.')
      }
    }
  }
  return (
    <div className="copy-input-field">
      <label htmlFor={id}>{label}</label>
      <span className="copy-input-shell">
        <input
          id={id}
          aria-label={label}
          ref={inputRef}
          value={value}
          readOnly
          title={title}
          autoComplete="off"
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button
          type="button"
          className="copy-input-button"
          aria-label={`Copy ${label.toLowerCase()}`}
          title={copied ? 'Copied' : `Copy ${label.toLowerCase()}`}
          disabled={!value}
          onClick={() => void copy()}
        >
          {copied ? (
            <IconCheck size={17} aria-hidden="true" />
          ) : (
            <IconCopy size={17} aria-hidden="true" />
          )}
        </button>
      </span>
      {message && (
        <span className="copy-input-message" role="status">
          {message}
        </span>
      )}
    </div>
  )
}
