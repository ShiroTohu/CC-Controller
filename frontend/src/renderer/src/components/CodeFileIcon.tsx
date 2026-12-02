import { IconFile } from '@tabler/icons-react'
import audioIcon from '../assets/file-icons/audio.svg'
import documentIcon from '../assets/file-icons/document.svg'
import imageIcon from '../assets/file-icons/image.svg'
import jsonIcon from '../assets/file-icons/json.svg'
import luaIcon from '../assets/file-icons/lua.svg'
import markdownIcon from '../assets/file-icons/markdown.svg'
import settingsIcon from '../assets/file-icons/settings.svg'
import yamlIcon from '../assets/file-icons/yaml.svg'

const fileIcons = new Map([
  ['.lua', luaIcon],
  ['.luau', luaIcon],
  ['.json', jsonIcon],
  ['.jsonc', jsonIcon],
  ['.md', markdownIcon],
  ['.markdown', markdownIcon],
  ['.txt', documentIcon],
  ['.log', documentIcon],
  ['.cfg', settingsIcon],
  ['.conf', settingsIcon],
  ['.ini', settingsIcon],
  ['.settings', settingsIcon],
  ['.toml', settingsIcon],
  ['.yaml', yamlIcon],
  ['.yml', yamlIcon],
  ['.nfp', imageIcon],
  ['.nft', imageIcon],
  ['.png', imageIcon],
  ['.jpg', imageIcon],
  ['.jpeg', imageIcon],
  ['.gif', imageIcon],
  ['.dfpwm', audioIcon],
  ['.wav', audioIcon],
  ['.mp3', audioIcon]
])

export function CodeFileIcon({ path }: { path: string }): React.JSX.Element {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  const extension = dot < 0 ? '' : name.slice(dot)
  const icon = name === 'startup' ? luaIcon : fileIcons.get(extension)

  return icon ? (
    <img className="code-file-icon" src={icon} alt="" aria-hidden="true" draggable={false} />
  ) : (
    <IconFile className="code-file-icon" aria-hidden="true" />
  )
}
