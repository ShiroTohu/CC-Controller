import test from 'node:test'
import assert from 'node:assert/strict'
import { draggablePanel } from '../../frontend/src/renderer/src/lib/draggablePanel.ts'

test('settings header drags, clamps, preserves clicks and removes listeners', () => {
  const originalWindow = globalThis.window
  const viewport = new EventTarget()
  Object.assign(viewport, { innerWidth: 800, innerHeight: 600 })
  globalThis.window = viewport
  const panel = {
    style: {}, offsetWidth: 320,
    getBoundingClientRect() {
      return { left: parseFloat(this.style.left ?? '10'), top: parseFloat(this.style.top ?? '10') }
    }
  }
  const header = new EventTarget()
  const captures = new Set()
  Object.assign(header, {
    offsetHeight: 24, classList: { add() {}, remove() {} },
    setPointerCapture: id => captures.add(id),
    hasPointerCapture: id => captures.has(id),
    releasePointerCapture: id => captures.delete(id)
  })
  const send = (type, properties = {}) => {
    const event = new Event(type, { cancelable: true })
    Object.assign(event, { pointerId: 1, isPrimary: true, button: 0, clientX: 20, clientY: 20, ...properties })
    header.dispatchEvent(event)
    return event
  }
  try {
    const cleanup = draggablePanel(panel, header)
    send('pointerdown')
    send('pointermove', { clientX: 22 })
    send('pointerup')
    assert.deepEqual(panel.style, {}, 'A click or tiny movement must not reposition the panel')
    assert.equal(send('click', { detail: 1 }).defaultPrevented, false)
    send('pointerdown')
    send('pointermove', { clientX: 120, clientY: 70 })
    assert.deepEqual(panel.style, { position: 'fixed', left: '110px', top: '60px' })
    send('pointerup')
    assert.equal(captures.size, 0)
    assert.equal(send('click', { detail: 1 }).defaultPrevented, true, 'Dragging must not collapse settings')
    assert.equal(send('click', { detail: 0 }).defaultPrevented, false, 'Keyboard clicks still work')
    send('pointerdown')
    send('pointermove', { clientX: 9999, clientY: 9999 })
    send('pointercancel')
    assert.equal(panel.style.left, '480px')
    assert.equal(panel.style.top, '576px')
    viewport.innerWidth = 400
    viewport.innerHeight = 300
    viewport.dispatchEvent(new Event('resize'))
    assert.equal(panel.style.left, '80px')
    assert.equal(panel.style.top, '276px')
    send('pointerdown')
    send('pointermove', { clientX: -999, clientY: -999 })
    send('pointerup')
    assert.equal(panel.style.left, '0px')
    assert.equal(panel.style.top, '0px')
    cleanup()
    send('pointerdown')
    send('pointermove', { clientX: 200 })
    assert.equal(panel.style.left, '0px', 'Cleanup removes drag handlers')
  } finally {
    globalThis.window = originalWindow
  }
})
