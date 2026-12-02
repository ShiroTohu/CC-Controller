import { WorldLightingSettings } from './WorldLightingSettings'

export function WorldSettings(): React.JSX.Element {
  return (
    <section className="world-settings" aria-label="World settings">
      <header>
        <strong>World settings</strong>
      </header>
      <WorldLightingSettings />
    </section>
  )
}
