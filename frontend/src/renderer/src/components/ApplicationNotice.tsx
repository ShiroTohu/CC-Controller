import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { IconCircleCheck } from '@tabler/icons-react'

export function ApplicationNotice({
  notice,
  onDismiss
}: {
  notice: { id: number; message: string } | null
  onDismiss: () => void
}): React.JSX.Element | null {
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(onDismiss, 3000)
    return () => clearTimeout(timer)
  }, [notice?.id, onDismiss])
  if (!notice) return null
  return createPortal(
    <div className="application-notice" role="status" aria-live="polite">
      <button
        type="button"
        onClick={onDismiss}
        aria-label={`${notice.message} — dismiss notification`}
      >
        <IconCircleCheck size={20} aria-hidden="true" />
        {notice.message}
      </button>
    </div>,
    document.body
  )
}
