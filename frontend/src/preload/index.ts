import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { resourcePackChannels } from '../shared/resourcePacks'
import type { ResourcePackStorage } from '../shared/resourcePacks'

const resourcePacks: ResourcePackStorage = {
  list: () => ipcRenderer.invoke(resourcePackChannels.list),
  read: (id) => ipcRenderer.invoke(resourcePackChannels.read, id),
  install: (pack, zip) => ipcRenderer.invoke(resourcePackChannels.install, pack, zip),
  activate: (id) => ipcRenderer.invoke(resourcePackChannels.activate, id),
  remove: (id) => ipcRenderer.invoke(resourcePackChannels.remove, id)
}
const api = { resourcePacks }

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
