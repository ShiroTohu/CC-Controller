import { useCallback, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCircleCheck } from '@tabler/icons-react'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'

type Notice = { id: number; message: string }
let sequence = 0
export function useApplicationNotices() {
  const [notices, setNotices] = useState<Notice[]>([])
  const notify = useCallback((message: string) => {
    const notice = { id: ++sequence, message }
    setNotices((current) => [...current, notice].slice(-3))
  }, [])
  const dismiss = useCallback(
    (id: number) => setNotices((current) => current.filter((n) => n.id !== id)),
    []
  )
  return { notices, notify, dismiss }
}

function NoticeItem({ notice, onDismiss }: { notice: Notice; onDismiss: (id: number) => void }) {
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setLeaving(true), 3000)
    return () => clearTimeout(timer)
  }, [notice.id])
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => onDismiss(notice.id), 180)
    return () => clearTimeout(timer)
  }, [leaving, notice.id, onDismiss])
  return (
    <div className="application-notice-item" data-leaving={leaving} role="status">
      <div>
        <button
          type="button"
          onClick={() => setLeaving(true)}
          aria-label={`${notice.message} — dismiss notification`}
        >
          <IconCircleCheck size={20} aria-hidden="true" />
          {notice.message}
        </button>
      </div>
    </div>
  )
}

export function ApplicationNotice({
  notices,
  onDismiss
}: {
  notices: Notice[]
  onDismiss: (id: number) => void
}): React.JSX.Element | null {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  if (!notices.length) return null
  return createPortal(
    <div className="application-notice" aria-live="polite" aria-label="Notifications">
      {notices.slice(-3).map((notice) => (
        <NoticeItem key={notice.id} notice={notice} onDismiss={onDismiss} />
      ))}
    </div>,
    fullscreenViewport ?? document.querySelector('.world-viewport') ?? document.body
  )
}
