import { useCallback, useEffect, useRef, useState } from 'react'
import type { BlockData, BlockState } from './BlockData'
import { api, APIError } from '../lib/api'
import {
  blockCoordinates,
  blockEditorProperties,
  blockPropertyValue
} from './blockEditorProperties'
import type {
  BlockProperty,
  EditableBlockData,
  PropertyEdits,
  PropertyValue
} from './blockEditorProperties'

function PropertyInput({
  property,
  value,
  onChange
}: {
  property: BlockProperty
  value: PropertyValue | undefined
  onChange: (value: PropertyValue) => void
}): React.JSX.Element {
  const label = `Block property ${property.key}`
  const options = property.options ?? (property.type === 'boolean' ? [false, true] : undefined)
  if (options) {
    // Preserve nonstandard values from compatible/modded servers in the menu.
    const choices =
      value !== undefined && !options.some((option) => option === value)
        ? [...options, value]
        : options
    return (
      <select
        aria-label={label}
        value={value === undefined ? '' : JSON.stringify(value)}
        onChange={(event) => onChange(JSON.parse(event.currentTarget.value))}
      >
        <option value="" disabled>
          Unknown
        </option>
        {choices.map((option) => (
          <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
            {String(option)}
          </option>
        ))}
      </select>
    )
  }
  return (
    <input
      aria-label={label}
      type={property.type === 'number' ? 'number' : 'text'}
      step="any"
      maxLength={200}
      placeholder="Unknown"
      value={value === undefined ? '' : String(value)}
      onChange={(event) => {
        const text = event.currentTarget.value
        if (property.type === 'number') {
          if (text !== '' && Number.isFinite(Number(text))) onChange(Number(text))
        } else onChange(text)
      }}
    />
  )
}

/** One coordinate in one scope. Never writes defaults or inferred state. */
export function BlockPropertyEditor({
  block,
  worldId,
  dimension,
  live,
  inferredState,
  onUpdated,
  onClose,
  onFocus
}: {
  block: BlockData
  worldId: number
  dimension: string
  live: boolean
  inferredState?: BlockState
  onUpdated?: (block: EditableBlockData) => void
  onClose: () => void
  onFocus?: (block: BlockData) => void
}): React.JSX.Element {
  const [row, setRow] = useState<EditableBlockData>()
  const [edits, setEdits] = useState<PropertyEdits>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const current = useRef({ row, edits, live, onUpdated })
  current.current = { row, edits, live, onUpdated }
  const sequence = useRef(0)
  const mutation = useRef(false)
  const mounted = useRef(true)
  const query = new URLSearchParams({ world_id: String(worldId), dimension })
  const path = `/blocks/${block.x}/${block.y}/${block.z}`
  const endpoint = `${path}?${query}`
  const propertiesEndpoint = `${path}/properties?${query}`
  const load = useCallback(
    async (discard = false): Promise<void> => {
      if (mutation.current) return
      const request = ++sequence.current
      setLoading(true)
      setError('')
      try {
        const next = await api<EditableBlockData>(endpoint)
        if (!mounted.current || request !== sequence.current) return
        const previous = current.current
        if (discard) {
          setEdits({})
          setConflict(false)
          setMessage('')
        } else if (
          previous.row &&
          previous.row.state_revision !== next.state_revision &&
          Object.keys(previous.edits).length
        ) {
          setConflict(true)
        }
        setRow(next)
        setFresh(true)
      } catch (failure) {
        if (!mounted.current || request !== sequence.current) return
        setFresh(false)
        setError(failure instanceof Error ? failure.message : 'Could not load this block.')
      } finally {
        if (mounted.current && request === sequence.current) setLoading(false)
      }
    },
    [endpoint]
  )
  const observation = JSON.stringify([
    block.name,
    block.state,
    block.manual_state,
    block.state_revision
  ])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load, observation, live])
  const save = async (): Promise<void> => {
    if (
      mutation.current ||
      !row?.editable ||
      !live ||
      !fresh ||
      loading ||
      conflict ||
      !Object.keys(edits).length
    )
      return
    mutation.current = true
    const request = ++sequence.current
    setSaving(true)
    setError('')
    setMessage('')
    let refresh = false
    try {
      const next = await api<EditableBlockData>(propertiesEndpoint, 'PATCH', {
        expected_revision: row.state_revision,
        properties: edits
      })
      if (!mounted.current || request !== sequence.current) return
      setRow(next)
      setEdits({})
      current.current = { ...current.current, row: next, edits: {} }
      setConflict(false)
      setMessage('Map properties saved. This does not change the Minecraft world.')
      current.current.onUpdated?.(next)
      refresh = true
    } catch (failure) {
      if (!mounted.current || request !== sequence.current) return
      if (failure instanceof APIError && failure.status === 409) {
        setConflict(true)
        refresh = true
      } else setError(failure instanceof Error ? failure.message : 'Could not save properties.')
    } finally {
      mutation.current = false
      if (mounted.current) {
        setSaving(false)
        // Catch inspections/replacements that arrived while the write was in flight.
        if (refresh) void load()
      }
    }
  }
  const displayed = row ?? block
  const properties = blockEditorProperties(displayed, inferredState)
  const withoutManual = { ...displayed, manual_state: null }
  const disabled = !live || !row?.editable || !fresh || loading || saving || conflict
  return (
    <section className="block-property-editor" aria-label="Block details">
      <header>
        <strong>Block details</strong>
        <button type="button" onClick={onClose} aria-label="Close block details">
          Close
        </button>
      </header>
      <code>{displayed.name}</code>
      <p>
        {blockCoordinates(block)} · World #{worldId} · {dimension}
      </p>
      {onFocus && (
        <button type="button" onClick={() => onFocus(displayed)}>
          Focus block
        </button>
      )}
      <small>
        Edits affect this mapped block only, not the Minecraft world or turtle navigation.
      </small>
      {!live && <p role="status">Disconnected. Reconnect before editing.</p>}
      {row && !row.editable && (
        <p role="status">Read-only shared observation. Only the block owner can edit it.</p>
      )}
      {loading && <p role="status">Loading current block…</p>}
      {error && <p role="alert">{error}</p>}
      {conflict && (
        <p role="alert">
          This block changed on the server. Your draft was not applied. Reload latest before editing
          again.
        </p>
      )}
      <button type="button" disabled={saving || loading} onClick={() => void load(true)}>
        Reload latest
      </button>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <fieldset disabled={disabled}>
          <legend>Properties</legend>
          {properties.map((property) => {
            const { key } = property
            const source = blockPropertyValue(displayed, key, inferredState)
            const underlying = blockPropertyValue(withoutManual, key, inferredState)
            const staged = Object.hasOwn(edits, key)
            const value = staged
              ? edits[key] === null
                ? underlying.value
                : edits[key]!
              : source.value
            return (
              <div className="block-property-field" key={key}>
                <label>
                  {key}
                  <PropertyInput
                    property={property}
                    value={value}
                    onChange={(next) => {
                      setEdits((previous) => ({ ...previous, [key]: next }))
                      setMessage('')
                    }}
                  />
                </label>
                <small data-provenance={source.status}>
                  {staged
                    ? edits[key] === null
                      ? 'Draft: clear manual value'
                      : 'Unsaved manual value'
                    : source.status}
                </small>
                {underlying.status === 'Verified by turtle' &&
                  displayed.manual_state?.[key] !== undefined && (
                    <small>Last verified: {String(underlying.value)}</small>
                  )}
                <button
                  type="button"
                  disabled={displayed.manual_state?.[key] === undefined || edits[key] === null}
                  onClick={() => setEdits((previous) => ({ ...previous, [key]: null }))}
                >
                  Clear manual {key}
                </button>
              </div>
            )
          })}
          {!properties.length && <p>No known properties for this block.</p>}
        </fieldset>
        <div className="block-filter-actions">
          <button type="submit" disabled={disabled || !Object.keys(edits).length}>
            Save block properties
          </button>
          <button
            type="button"
            disabled={saving || !Object.keys(edits).length}
            onClick={() => setEdits({})}
          >
            Discard draft
          </button>
        </div>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  )
}
