import { useRef } from 'react'
import {
  installResourcePack,
  removeResourcePack,
  selectResourcePack,
  useResourcePacks
} from '../hooks/useResourcePacks'

export function ResourcePackSettings(): React.JSX.Element {
  const { packs, activeId, busy, error } = useResourcePacks()
  const fileInput = useRef<HTMLInputElement>(null)
  return (
    <section className="radix-settings" aria-labelledby="resource-packs-heading">
      <div className="settings-section">
        <div className="settings-section-content">
          <h3 id="resource-packs-heading">Resource Packs</h3>
          <div>Import a Minecraft Java resource pack ZIP for terrain textures.</div>
          <input
            ref={fileInput}
            type="file"
            accept=".zip,application/zip"
            aria-label="Resource pack ZIP"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void installResourcePack(file)
            }}
          />
          <div>
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
              Import ZIP…
            </button>{' '}
            <button
              type="button"
              disabled={busy || activeId === null}
              onClick={() => void selectResourcePack(null)}
            >
              Use default colors
            </button>
          </div>
          {packs.map((pack) => (
            <div className="settings-field" key={pack.id}>
              <span style={{ overflowWrap: 'anywhere' }}>
                {pack.name}
                {pack.id === activeId ? ' · Active' : ''}
              </span>
              <div>
                <button
                  type="button"
                  aria-label={`Use ${pack.name}`}
                  disabled={busy || pack.id === activeId}
                  onClick={() => void selectResourcePack(pack.id)}
                >
                  Use pack
                </button>{' '}
                <button
                  type="button"
                  aria-label={`Remove ${pack.name}`}
                  disabled={busy}
                  onClick={() => void removeResourcePack(pack.id)}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
          {busy && <div role="status">Loading resource packs…</div>}
          {error && <div role="alert">{error}</div>}
        </div>
      </div>
    </section>
  )
}
