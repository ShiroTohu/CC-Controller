import { useState } from 'react'
import steveTexture from '../assets/steve_texture.png'
import type { MinecraftProfile } from '../hooks/useMinecraftProfile'
import { apiURL } from '../lib/apiServer'

/** Face pixels (8,8)..(15,15), plus the transparent hat layer at (40,8). */
export function MinecraftFace({
  profile,
  size = 20
}: {
  profile: MinecraftProfile
  size?: number
}): React.JSX.Element {
  const requested =
    profile.has_skin && profile.skin_version
      ? apiURL(`/auth/minecraft-profile/skin?v=${encodeURIComponent(profile.skin_version)}`)
      : steveTexture
  const [failed, setFailed] = useState('')
  const source = failed === requested ? steveTexture : requested
  return (
    <span className="minecraft-face" style={{ width: size, height: size }} aria-hidden="true">
      <img
        src={source}
        className="minecraft-face-base"
        alt=""
        draggable={false}
        onError={() => {
          if (source !== steveTexture) setFailed(requested)
        }}
      />
      {profile.show_hat && (
        <img
          src={source}
          className="minecraft-face-hat"
          alt=""
          draggable={false}
          onError={() => {
            if (source !== steveTexture) setFailed(requested)
          }}
        />
      )}
    </span>
  )
}
