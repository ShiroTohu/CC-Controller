import type GUI from 'lil-gui'
import type { Controller } from 'lil-gui'
import { addCopyButton } from './copyInput'

/** Keep temporary account controls native to lil-gui, including secret fields. */
export function guiText<T extends object>(
  gui: GUI,
  model: T,
  property: keyof T,
  label: string,
  options: {
    secret?: boolean
    readOnly?: boolean
    maxLength?: number
    ariaLabel?: string
    copyable?: boolean
  } = {}
): Controller {
  const controller = gui.add(model, property).name(label)
  const input = controller.domElement.querySelector('input')
  if (input) {
    input.type = options.secret ? 'password' : 'text'
    input.readOnly = options.readOnly || false
    input.autocomplete = 'off'
    input.spellcheck = false
    if (options.maxLength) input.maxLength = options.maxLength
    input.setAttribute('aria-label', options.ariaLabel || label)
    if (options.copyable && !options.secret) addCopyButton(input, options.ariaLabel || label)
  }
  return controller
}

export function guiRequests(gui: GUI) {
  let disposed = false
  let busy = false
  const state = { status: 'Ready' }
  const status = guiText(gui, state, 'status', 'Status', { readOnly: true })
  status.domElement.setAttribute('role', 'status')
  status.domElement.setAttribute('aria-live', 'polite')
  const message = (text: string) => {
    if (disposed) return
    state.status = text
    status.updateDisplay()
  }
  return {
    active: () => !disposed,
    message,
    run: async (action: () => Promise<unknown>, success = 'Saved.') => {
      if (disposed || busy) return
      busy = true
      message('Working…')
      try {
        await action()
        message(success)
      } catch (error) {
        message((error as Error).message)
      } finally {
        busy = false
      }
    },
    dispose: () => {
      disposed = true
    }
  }
}

export function guiIssuedKey(gui: GUI) {
  let folder: GUI | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const state = { key: '', expires: '' }
  let keyControl: Controller | undefined
  const clear = () => {
    if (timer) clearTimeout(timer)
    state.key = ''
    keyControl?.updateDisplay()
    folder?.destroy()
    folder = undefined
    keyControl = undefined
  }
  return {
    clear,
    show: (result: { key: string; expires_at: number }) => {
      clear()
      folder = gui.addFolder('Single-use key')
      // Initial values stay empty, so reset/save metadata does not retain a key.
      keyControl = guiText(folder, state, 'key', 'Key', {
        readOnly: true,
        copyable: true,
        ariaLabel: 'Generated single-use key'
      })
      state.key = result.key
      state.expires = new Date(result.expires_at * 1000).toLocaleString()
      keyControl.updateDisplay()
      guiText(folder, state, 'expires', 'Expires', { readOnly: true })
      folder.add({ hide: clear }, 'hide').name('Hide key')
      folder.domElement.scrollIntoView({ block: 'nearest' })
      timer = setTimeout(clear, Math.max(1, result.expires_at * 1000 - Date.now()))
    }
  }
}
