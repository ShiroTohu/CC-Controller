import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const [debug, web] = process.argv.slice(2)
const nearCount = 75
const wholeCount = 99
const expectedSolid = wholeCount * 512
const fixturePack = readFileSync(`${process.env.PROBE_BROWSER_SCRATCH}/pack.zip`).toString('base64')

function processMemory() {
  const root = Number(process.env.PROBE_CHROMIUM_PID)
  if (!root || process.platform !== 'linux') return null
  const children = new Map()
  for (const pid of readdirSync('/proc').filter((entry) => /^\d+$/.test(entry))) {
    try {
      const parent = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1])
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(Number(pid))
    } catch {
      // Processes can exit between listing and reading.
    }
  }
  const totals = {}
  const pids = [root]
  for (const pid of pids) {
    pids.push(...children.get(pid) ?? [])
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      const type = pid === root ? 'browser' : /(?:^|[\0 ])--type=([a-z-]+)(?=$|[\0 ])/.exec(args)?.[1] ?? 'other'
      const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
      const pssKiB = Number(/^Pss:\s+(\d+)/m.exec(rollup)[1])
      const counters = totals[type] ??= { processes: 0, pssKiB: 0 }
      counters.processes++
      counters.pssKiB += pssKiB
    } catch {
      // Account only for live readable members of this disposable process tree.
    }
  }
  return totals
}
const tab = await (await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((resolve) => socket.on('open', resolve))
let sequence = 0
const pending = new Map()
socket.on('message', (raw) => {
  const event = JSON.parse(raw)
  const request = pending.get(event.id)
  if (!request) return
  clearTimeout(request.timer)
  pending.delete(event.id)
  if (event.error) request.reject(new Error(event.error.message))
  else request.resolve(event.result)
})

function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`${method} timed out`))
    }, 35000)
    pending.set(id, { timer, resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(expression) {
  const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
  return reply.result.value
}

async function until(expression) {
  const end = performance.now() + 32000
  while (performance.now() < end) {
    try {
      if (await evaluate(`Boolean(${expression})`)) return
    } catch (error) {
      if (!/context|navigat/i.test(error.message)) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 45))
  }
  throw new Error(`Missing probe condition: ${expression}`)
}

function installProbe(zipBase64, expectedNear, expectedWhole) {
  performance.setResourceTimingBufferSize(2000)
  const now = () => performance.now()
  const marks = {}
  const loaded = new Map()
  const completedMeshes = new Set()
  const nearbyMeshes = new Set()
  let meshReferences = []
  const seenArrays = new WeakSet()
  const edits = {}
  let timestamps = null
  let visibleRange = null
  let uploadedBytes = 0
  let atlasBytes = 0
  const gpuBuffers = new WeakMap()
  const bindings = new WeakMap()
  const gl = WebGL2RenderingContext.prototype
  function wrap(name, wrapped) {
    const original = gl[name]
    gl[name] = function (...args) {
      const result = original.apply(this, args)
      wrapped(this, args)
      return result
    }
  }
  wrap('bindBuffer', (context, [target, buffer]) => {
    if (!bindings.has(context)) bindings.set(context, new Map())
    bindings.get(context).set(target, buffer)
  })
  wrap('bufferData', (context, [target, data]) => {
    const buffer = bindings.get(context)?.get(target)
    if (!buffer) return
    uploadedBytes -= gpuBuffers.get(buffer) ?? 0
    const bytes = typeof data === 'number' ? data : data?.byteLength ?? 0
    uploadedBytes += bytes
    gpuBuffers.set(buffer, bytes)
  })
  wrap('deleteBuffer', (_, [buffer]) => {
    uploadedBytes -= gpuBuffers.get(buffer) ?? 0
    gpuBuffers.delete(buffer)
  })
  for (const method of ['texImage2D', 'texSubImage2D']) {
    wrap(method, (_, args) => {
      for (const source of args) {
        if (source instanceof HTMLCanvasElement) {
          atlasBytes = Math.max(atlasBytes, source.width * source.height * 4)
        }
      }
    })
  }
  const baseFetch = window.fetch
  window.fetch = async (...args) => {
    if (typeof args[0] === 'string' && args[0].includes('/blocks/chunks?')) {
      marks.firstChunksRequest ??= now()
    }
    const response = await baseFetch(...args)
    if (!response.ok || !response.url.includes('/blocks/chunks')) return response
    const json = response.json.bind(response)
    response.json = async () => {
      const body = await json()
      for (const { x, y, z, revision, blocks, air } of body.chunks) {
        const section = `${x},${y},${z}`
        if (!blocks.length && !air?.length) loaded.delete(section)
        else loaded.set(section, { revision, solids: blocks.length, air: air?.length ?? 0 })
        for (const block of blocks) {
          const edit = edits[`${section}/${block.name}`]
          if (edit?.started != null) edit.fetched ??= now()
        }
      }
      if (loaded.size >= expectedWhole) marks.wholeReceived ??= now()
      return body
    }
    return response
  }
  window.WebSocket = class extends window.WebSocket {
    send(data) {
      if (this.url.includes('/client/ws') && JSON.parse(data).chunks?.length) {
        marks.watch ??= now()
        marks.watches = (marks.watches ?? 0) + 1
      }
      return super.send(data)
    }
  }
  window.Worker = class extends window.Worker {
    constructor(url, options) {
      super(url, options)
      if (options?.name !== 'terrain-mesher') return
      this.addEventListener('message', ({ data }) => {
        if (!this.job) return
        const { key, submitted } = this.job
        if (Math.abs(Number(key.split(',')[0])) <= 2) nearbyMeshes.add(key)
        completedMeshes.add(key)
        for (const value of Object.values(data)) {
          if (!ArrayBuffer.isView(value) || seenArrays.has(value.buffer)) continue
          seenArrays.add(value.buffer)
          meshReferences.push(new WeakRef(value.buffer))
        }
        for (const [id, edit] of Object.entries(edits)) {
          if (id.startsWith(`${key}/`) && edit.fetched != null && edit.fetched <= submitted) edit.workerDone ??= now()
        }
        marks.meshJobs = (marks.meshJobs ?? 0) + 1
        marks.lastMeshResult = now()
      })
    }
    postMessage(message, transfer) {
      if (message.chunk?.key) this.job = { key: message.chunk.key, submitted: now() }
      return super.postMessage(message, transfer)
    }
  }
  function raf(time) {
    const visible = Number(
      (/Blocks:\s*([\d,]+)/.exec(document.querySelector('.world-footer')?.textContent ?? '')?.[1] ?? '0')
        .replace(/,/g, '')
    )
    if (visible > 0) marks.firstVisible ??= now()
    if (visibleRange && visible > 0) {
      visibleRange.min = Math.min(visibleRange.min, visible)
      visibleRange.max = Math.max(visibleRange.max, visible)
    }
    if (nearbyMeshes.size >= expectedNear) marks.nearFramesReady ??= now()
    if (completedMeshes.size >= expectedWhole) marks.wholeFramesReady ??= now()
    timestamps?.push(time)
    requestAnimationFrame(raf)
  }
  requestAnimationFrame(raf)
  const savePack = async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('cc-controller.resource-packs', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('resource-packs')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const zip = Uint8Array.from(atob(zipBase64), (byte) => byte.charCodeAt(0))
    await new Promise((resolve, reject) => {
      const tx = db.transaction('resource-packs', 'readwrite')
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
      tx.objectStore('resource-packs').put(zip.buffer, 'probe')
      tx.objectStore('resource-packs').put({
        activeId: 'probe', packs: [{ id: 'probe', name: 'Synthetic 32px', bytes: zip.byteLength, installedAt: 0 }]
      }, 'catalog')
    })
    db.close()
  }
  window.probe = {
    marks,
    edits,
    ready: false,
    sampleStart() {
      timestamps = []
      visibleRange = { min: Infinity, max: 0 }
    },
    sampleEnd() {
      const deltas = timestamps.slice(1).map((time, index) => time - timestamps[index]).sort((a, b) => a - b)
      const percentile = (n) => deltas[Math.max(0, Math.ceil(deltas.length * n) - 1)]
      const fps = deltas.length ? deltas.length * 1000 / (timestamps.at(-1) - timestamps[0]) : 0
      timestamps = null
      const visible = visibleRange
      visibleRange = null
      return { n: deltas.length, fps, p50: percentile(.50), p95: percentile(.95), p99: percentile(.99), max: deltas.at(-1), visible }
    },
    summary() {
      meshReferences = meshReferences.filter((ref) => ref.deref())
      const totals = [...loaded.values()].reduce((sum, { solids, air }) => (
        { solids: sum.solids + solids, air: sum.air + air }
      ), { solids: 0, air: 0 })
      const chunks = performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/api/v1/blocks/chunks?'))
      const canvas = document.querySelector('.viewport-scene canvas')
      const renderer = canvas?.getContext('webgl2')
      const debug = renderer?.getExtension('WEBGL_debug_renderer_info')
      return {
        ...totals, sections: loaded.size, meshResults: completedMeshes.size,
        meshOutputBytes: meshReferences.reduce((bytes, ref) => bytes + (ref.deref()?.byteLength ?? 0), 0),
        glBufferBytes: uploadedBytes, atlasBaseRGBABytes: atlasBytes,
        drawingBuffer: renderer && [renderer.drawingBufferWidth, renderer.drawingBufferHeight],
        renderer: debug && renderer.getParameter(debug.UNMASKED_RENDERER_WEBGL),
        chunks: chunks.length, chunkBytes: chunks.reduce((sum, row) => sum + row.encodedBodySize, 0)
      }
    },
    async runWriters(iterations, finalMaterial) {
      const owners = [[1, 1], [17, 1], [1, 17], [-15, 1]]
      const csrf = document.cookie.match(/(?:^|; )cc_csrf=([^;]+)/)?.[1]
      const counts = {}
      for (let i = 0; i < iterations; i++) {
        const name = i === iterations - 1 ? finalMaterial : i % 2 ? 'minecraft:emerald_block' : 'minecraft:gold_block'
        await Promise.all(owners.map(async ([x, z]) => {
          const key = `${Math.floor(x / 16)},3,${Math.floor(z / 16)}/${name}`
          edits[key] ??= { started: now() }
          const reply = await fetch(`/api/v1/blocks/${x}/49/${z}?world_id=1&dimension=minecraft%3Aoverworld`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
            body: JSON.stringify({ name })
          })
          counts[reply.status] = (counts[reply.status] ?? 0) + 1
        }))
        await new Promise((resolve) => setTimeout(resolve, 260))
      }
      return counts
    },
    clearEdits() {
      for (const key of Object.keys(edits)) delete edits[key]
    },
    async diskRoundTrip() {
      const db = await new Promise((resolve, reject) => {
        const beforeOpen = now()
        const open = indexedDB.open('cc-controller.probe-sections', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('sections')
        open.onsuccess = () => resolve({ store: open.result, openMs: now() - beforeOpen })
        open.onerror = () => reject(open.error)
      })
      function transaction(mode, run) {
        const start = now()
        return new Promise((resolve, reject) => {
          const tx = db.store.transaction('sections', mode)
          const requests = run(tx.objectStore('sections'))
          tx.oncomplete = () => resolve({ ms: now() - start, values: requests.map((request) => request.result) })
          tx.onabort = () => reject(tx.error)
        })
      }
      const sections = Array.from({ length: expectedWhole }, (_, index) => {
        const bytes = new Uint8Array(4096)
        bytes.fill(index)
        return bytes
      })
      try {
        const wrote = await transaction('readwrite', (store) => sections.map((bytes, index) => store.put(bytes, `${index}:v1`)))
        const read = await transaction('readonly', (store) => sections.map((_, index) => store.get(`${index}:v1`)))
        const miss = await transaction('readonly', (store) => [store.get('0:v2')])
        return {
          sections: sections.length, bytes: sections.length * 4096, openMs: db.openMs, putMs: wrote.ms, getMs: read.ms,
          hit: read.values.every((value, index) => value?.length === 4096 && value[4095] === index),
          staleMiss: miss.values[0] === undefined
        }
      } finally {
        db.store.close()
      }
    }
  }
  savePack().then(() => { window.probe.ready = true })
}

async function heap() {
  await cdp('HeapProfiler.collectGarbage')
  await cdp('HeapProfiler.collectGarbage')
  const memory = await cdp('Runtime.getHeapUsage')
  return { heapBytes: memory.usedSize, backingBytes: memory.backingStorageSize, processPss: processMemory() }
}

async function selectFilter() {
  await evaluate(`document.querySelector('[aria-label="Filter blocks"]').click()`)
  await until(`document.querySelector('.block-type-filter input[type="checkbox"]')`)
  await evaluate(`[...document.querySelectorAll('.block-type-filter label')]
    .find(label => label.textContent.includes('minecraft:stone')).querySelector('input').click()`)
  await until(`document.querySelector('.block-type-filter').textContent.includes('1 types selected')`)
}

async function idle() {
  await evaluate('window.probe.sampleStart()')
  await new Promise((resolve) => setTimeout(resolve, 2000))
  return await evaluate('window.probe.sampleEnd()')
}

async function burst(withZoom, finalMaterial) {
  await evaluate('window.probe.clearEdits(); window.probe.sampleStart()')
  const writers = evaluate(`window.probe.runWriters(12, ${JSON.stringify(finalMaterial)})`)
  await new Promise((resolve) => setTimeout(resolve, 900))
  const during = await cdp('Runtime.getHeapUsage')
  const duringMemory = { heapBytes: during.usedSize, backingBytes: during.backingStorageSize, processPss: processMemory() }
  if (withZoom) {
    await evaluate('document.activeElement?.blur()')
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
  }
  const writes = await writers
  const frames = await evaluate('window.probe.sampleEnd()')
  const activeResults = await evaluate('Object.values(window.probe.edits).filter((entry) => entry.workerDone).length')
  await until(`Object.entries(window.probe.edits).filter(([key, edit]) =>
    key.endsWith(${JSON.stringify(`/${finalMaterial}`)}) && edit.workerDone).length === 4`)
  const edits = await evaluate('Object.values(window.probe.edits)')
  return {
    writes, frames, duringMemory, activeResults, fetched: edits.filter((entry) => entry.fetched).length,
    workerDone: edits.filter((entry) => entry.workerDone).length,
    firstWorkerMs: Math.min(...edits.filter((entry) => entry.workerDone).map((entry) => entry.workerDone - entry.started))
  }
}

try {
  await cdp('Page.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${installProbe})(${JSON.stringify(fixturePack)},${nearCount},${wholeCount})` })
  await cdp('Page.navigate', { url: web })
  await until(`window.probe?.ready && document.querySelector('#login-controls form')`)
  // The app may open the pack catalog before the seed transaction on first boot.
  await cdp('Page.reload')
  await until(`performance.getEntriesByType('navigation')[0]?.type === 'reload'
    && window.probe?.ready && document.querySelector('#login-controls form')`)
  const signedOut = await heap()
  await evaluate(`(() => {
    const form = document.querySelector('#login-controls form')
    form.elements.namedItem('username').value = 'viewport-probe'
    form.elements.namedItem('password').value = ${JSON.stringify(process.env.PROBE_BROWSER_PASSWORD)}
    form.requestSubmit()
  })()`)
  await until('window.probe?.marks.wholeFramesReady && window.probe?.marks.firstVisible && window.probe.summary().atlasBaseRGBABytes > 0')
  await until('performance.now() - window.probe.marks.lastMeshResult > 800')
  const loading = await evaluate('window.probe.marks')
  const memoryBefore = await heap()
  const terrain = await evaluate('window.probe.summary()')
  assert.equal(terrain.solids, expectedSolid)
  assert.equal(terrain.sections, wholeCount)
  assert.ok(terrain.atlasBaseRGBABytes > 0, `Texture atlas upload positive control: ${JSON.stringify(terrain)}`)
  const off = { memory: memoryBefore, terrain, idle: await idle(), stationary: await burst(false, 'minecraft:diamond_block') }
  const jobsBeforeFilter = await evaluate('window.probe.marks.meshJobs')
  await selectFilter()
  await until(`window.probe.marks.meshJobs > ${jobsBeforeFilter}
    && performance.now() - window.probe.marks.lastMeshResult > 800`)
  const onMemory = await heap()
  const on = { memory: onMemory, terrain: await evaluate('window.probe.summary()'), idle: await idle(),
    stationary: await burst(false, 'minecraft:lapis_block'), zoom: await burst(true, 'minecraft:redstone_block') }
  assert.equal(off.stationary.writes[200], 48, JSON.stringify(off.stationary.writes))
  assert.equal(on.stationary.writes[200], 48, JSON.stringify(on.stationary.writes))
  assert.equal(on.zoom.writes[200], 48, JSON.stringify(on.zoom.writes))
  assert.equal(on.zoom.frames.visible.max, expectedSolid, 'Frame the whole discovered fixture during updates')
  assert.equal(on.terrain.solids, expectedSolid)
  await evaluate(`document.querySelector('[aria-label="Worlds and servers: Synthetic terrain"]').click()`)
  await until(`[...document.querySelectorAll('[aria-label="Available worlds"] button')].some(b => b.textContent.includes('Empty control'))`)
  await evaluate(`[...document.querySelectorAll('[aria-label="Available worlds"] button')].find(b => b.textContent.includes('Empty control')).click()`)
  await until(`document.querySelector('[aria-label="Worlds and servers: Empty control"]')
    && document.querySelector('.world-footer')?.textContent.includes('Blocks: 0')`)
  await new Promise((resolve) => setTimeout(resolve, 900))
  const empty = { memory: await heap(), meshOutputBytes: (await evaluate('window.probe.summary()')).meshOutputBytes }
  const disk = await evaluate('window.probe.diskRoundTrip()')
  assert.ok(disk.hit && disk.staleMiss, 'IndexedDB positive and version-mismatch controls')
  console.log(JSON.stringify({ fixture: { sections: wholeCount, nearbySections: nearCount, solids: expectedSolid },
    sampling: { chromium: (await cdp('Browser.getVersion')).product, viewport: [1200, 800], syntheticWriters: 4 },
    signedOut, loading, off, on, empty, disk }))
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
