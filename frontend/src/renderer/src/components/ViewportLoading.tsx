import { Presence } from '@radix-ui/react-presence'
import { Spinner } from '@radix-ui/themes/components/spinner'

/** Only the spinner component is imported, not Radix Themes' global stylesheet. */
export function ViewportLoading({
  loading,
  label = 'Loading'
}: {
  loading: boolean
  label?: string
}): React.JSX.Element {
  return (
    <div className="viewport-loading-layer" aria-hidden={loading ? undefined : true}>
      <Presence present={loading}>
        <div
          className="viewport-loading"
          data-state={loading ? 'open' : 'closed'}
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span>{label}</span>
          <Spinner className="viewport-loading-spinner" loading aria-hidden="true" />
        </div>
      </Presence>
    </div>
  )
}
