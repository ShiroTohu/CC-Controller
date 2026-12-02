import { ElectronAPI } from '@electron-toolkit/preload'
import type { ResourcePackStorage } from '../shared/resourcePacks'

declare global {
  interface Window {
    electron: ElectronAPI
    api?: { resourcePacks: ResourcePackStorage }
  }
}
