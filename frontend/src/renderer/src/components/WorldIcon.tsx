import { useEffect, useState } from 'react'
import { IconCube } from '@tabler/icons-react'
import { api, type Account } from '../lib/api'

export function WorldIcon({ world }: { world: Account['worlds'][number] }): React.JSX.Element {
  const [icon, setIcon] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setIcon(null)
    if (world.server_address)
      void api<{ icon: string | null }>(`/auth/worlds/${world.id}/icon`)
        .then((result) => {
          if (alive && result.icon?.startsWith('data:image/png;base64,')) setIcon(result.icon)
        })
        .catch(() => {})
    return () => {
      alive = false
    }
  }, [world.id, world.server_address])
  return icon ? (
    <img
      className="world-server-icon"
      src={icon}
      alt=""
      width={24}
      height={24}
      onError={() => setIcon(null)}
    />
  ) : (
    <IconCube className="world-server-icon" size={24} stroke={1.5} aria-hidden="true" />
  )
}
