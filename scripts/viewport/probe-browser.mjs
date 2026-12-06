import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const [debug, web] = process.argv.slice(2)
const scratch = process.env.PROBE_BROWSER_SCRATCH
const manifestBytes = readFileSync(process.env.PROBE_MANIFEST)
const manifest = JSON.parse(manifestBytes)
const fixture = JSON.parse(readFileSync(`${scratch}/fixture.json`))
const mode = process.env.PROBE_MODE ?? 'profile'
assert.ok(['profile', 'renderer', 'loading', 'scope', 'legacy'].includes(mode) || (['fairness', 'fit'].includes(mode) && fixture.wide),
  'Fit and fairness modes require Wide Castle')
const backend = process.env.PROBE_RENDERER ?? 'webgl2'
assert.ok(['webgl2', 'webgpu'].includes(backend), 'Choose webgl2 or webgpu')
const profileLoad = mode === 'loading' && process.env.PROBE_LOADING_CPU_PROFILE === '1'
const lighting = process.env.PROBE_RENDERER_LIGHTING === '1'
const updateShadowsAlways = process.env.PROBE_SHADOW_ALWAYS === '1'
const measureGpuTime = process.env.PROBE_GPU_TIMING === '1'
const skipShaderDiagnostics = process.env.PROBE_SKIP_SHADER_DIAGNOSTICS === '1'
const throttleLane = process.env.PROBE_RETRY_LANE
assert.ok(throttleLane == null || ['index', 'body'].includes(throttleLane))
const expectFallback = process.env.PROBE_RENDERER_EXPECT_FALLBACK === '1'
if (mode === 'renderer') assert.ok(fixture.wide, 'Renderer mode requires Wide Castle')
const packBytes = readFileSync(`${scratch}/pack.zip`)
const fixturePack = packBytes.toString('base64')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const wholeCount = Object.keys(fixture.sections).length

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
async function connectDebugger(onEvent) {
  const response = await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })
  assert.ok(response.ok, 'Create an isolated DevTools tab')
  const tab = await response.json()
  const socket = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  let sequence = 0
  const pending = new Map()
  socket.on('message', (raw) => {
    const event = JSON.parse(raw)
    if (event.method) onEvent(event)
    const request = pending.get(event.id)
    if (!request) return
    clearTimeout(request.timer)
    pending.delete(event.id)
    if (event.error) request.reject(new Error(event.error.message))
    else request.resolve(event.result)
  })
  return {
    command(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++sequence
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`${method} timed out`))
        }, 35000)
        pending.set(id, { timer, resolve, reject })
        socket.send(JSON.stringify({ id, method, params, sessionId }))
      })
    },
    async close() {
      socket.close()
      await fetch(`${debug}/json/close/${tab.id}`)
    }
  }
}

const workers = new Set()
const browserErrors = new Set()
const main = await connectDebugger(({ method, params }) => {
  if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'worker') workers.add(params.sessionId)
  if (method === 'Target.detachedFromTarget') workers.delete(params.sessionId)
  if (method === 'Runtime.exceptionThrown') browserErrors.add(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
  if (method === 'Runtime.consoleAPICalled' && params.type === 'error')
    browserErrors.add(params.args.map(({ value, description }) => value ?? description).join(' '))
  if (method === 'Log.entryAdded' && params.entry.level === 'error')
    browserErrors.add(params.entry.text)
})
const cdp = main.command

async function evaluate(expression) {
  const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
  return reply.result.value
}

async function until(expression, timeout = 45000) {
  const end = performance.now() + timeout
  while (performance.now() < end) {
    try {
      if (await evaluate(`Boolean(${expression})`)) return
    } catch (error) {
      if (!/context|navigat/i.test(error.message)) throw error
    }
    await delay(45)
  }
  throw new Error(`Missing probe condition: ${expression}`)
}

function installProbe(zipBase64, fixture, longFrameMs, options) {
  const { rendererMode, backend, lighting, updateShadowsAlways, measureGpuTime, throttleLane,
    skipShaderDiagnostics, legacy } = options
  const hardware = {}
  const validationErrors = []
  if (rendererMode && location.protocol.startsWith('http')) {
    localStorage.setItem(`cc-controller.viewport-appearance.v1:${location.origin}:1:1`, JSON.stringify({
      useWebGPU: backend === 'webgpu',
      ...(lighting && { mode: 'skybox', timeSource: 'fixed', fixedTime: '22:00', lightingEffects: { softShadows: true } })
    }))
    if (backend === 'webgpu' && window.GPUAdapter) {
      const requestAdapter = GPU.prototype.requestAdapter
      GPU.prototype.requestAdapter = async function (...args) {
        hardware.adapterRequested = true
        const adapter = await requestAdapter.apply(this, args)
        hardware.adapterReturned = Boolean(adapter)
        return adapter
      }
      const requestDevice = GPUAdapter.prototype.requestDevice
      GPUAdapter.prototype.requestDevice = async function (...args) {
        hardware.deviceRequested = true
        const device = await requestDevice.apply(this, args)
        const { vendor, architecture, isFallbackAdapter } = this.info
        Object.assign(hardware, { vendor, architecture, isFallbackAdapter })
        device.addEventListener('uncapturederror', ({ error }) => {
          if (validationErrors.length < 20) validationErrors.push(error.message)
        })
        return device
      }
    }
  }
  performance.setResourceTimingBufferSize(4000)
  const now = () => performance.now()
  const marks = {}
  const loaded = new Map()
  const discovered = new Map()
  const indexPages = []
  const terrainRequests = []
  const sentinelDraws = {}
  const sentinelKeys = Object.fromEntries(
    Object.entries(fixture.sentinels).map(([name, point]) => [
      point.map((axis) => Math.floor(axis / 16)).join(','), name
    ])
  )
  const completedMeshes = new Set()
  const nearbyMeshes = new Set()
  const loadingFrames = []
  const loadingTasks = []
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    const observer = new PerformanceObserver((entries) => {
      if (marks.wholeSceneReady == null) {
        loadingTasks.push(...entries.getEntries().map(({ startTime, duration }) => ({
          start: startTime, duration
        })))
      }
    })
    observer.observe({ type: 'longtask' })
  }
  const expectedNear = new Set(fixture.nearKeys)
  const expectedKeys = Object.keys(fixture.sections)
  const expectedWhole = expectedKeys.length
  let meshReferences = []
  const seenArrays = new WeakSet()
  const edits = {}
  const markerPositions = new Map()
  let timestamps = null
  let renderTimes = null
  let shadowTerrainDraws = 0
  let shadowDrawsAtSampleStart = 0
  let gpuSamples
  let retryInjected = false
  let visibleRange = null
  let uploadedBytes = 0
  let atlasBytes = 0
  let sceneRef
  let viewRenderer
  let viewCamera
  const observedRenderers = []
  let viewportFrames = 0
  let animationFrames = 0
  let sceneAfterRender
  let peakHeapBytes = 0
  let lastHeapSampleAt = 0
  let holdNextBody
  let heldBody
  let oldViewportCanvas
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
  const sectionKey = (x, y, z) => `${Math.floor(x / 16)},${Math.floor(y / 16)},${Math.floor(z / 16)}`
  const terrainKey = (mesh) => {
    if (!mesh.userData.terrainChunk) return null
    const origin = mesh.userData.blocks?.origin
    if (origin) return sectionKey(...origin)
    const first = mesh.userData.blocks?.values().next().value
    return first ? sectionKey(first.x, first.y, first.z) : null
  }
  const sceneSections = (scene = sceneRef?.deref()) => {
    const sections = new Set()
    scene?.traverse((mesh) => {
      const key = terrainKey(mesh)
      if (key) sections.add(key)
    })
    return sections
  }
  window.__THREE_DEVTOOLS__ = new EventTarget()
  window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail: renderer }) => {
    if (!renderer.isWebGLRenderer && !renderer.isWebGPURenderer) return
    observedRenderers.push(renderer.isWebGPURenderer ? 'three-webgpu' : 'three-webgl')
    const render = renderer.render.bind(renderer)
    let currentDraws
    let currentCamera
    let shadowControl
    let timer
    let sampleShadow = false
    const recordDraw = (camera, geometry, mesh) => {
      if (camera !== currentCamera || !mesh.userData.terrainChunk) return
      const key = terrainKey(mesh)
      if (key) currentDraws.set(key, mesh)
      if (geometry.index?.count > 0) marks.firstTerrainDraw ??= now()
      const sentinel = sentinelKeys[key]
      if (sentinel && geometry.index?.count > 0) sentinelDraws[sentinel] ??= now()
      for (const position of markerPositions.get(key) ?? []) {
        const block = mesh.userData.blockLookup?.get(position)
        const edit = block && edits[`${key}/${block.name}`]
        if (edit) edit.drawn ??= now()
      }
    }
    if (renderer.isWebGLRenderer) {
      const renderBuffer = renderer.renderBufferDirect.bind(renderer)
      renderer.renderBufferDirect = (camera, targetScene, geometry, material, mesh, group) => {
        renderBuffer(camera, targetScene, geometry, material, mesh, group)
        if (renderer.getRenderTarget() === null) recordDraw(camera, geometry, mesh)
        else if (currentCamera && camera !== currentCamera && mesh.userData.terrainChunk) shadowTerrainDraws++
      }
      if (measureGpuTime) {
        const context = renderer.getContext()
        const extension = context.getExtension('EXT_disjoint_timer_query_webgl2')
        hardware.gpuTimer = !!extension
        if (extension) {
          const pending = []
          timer = {
            poll() {
              if (context.getParameter(extension.GPU_DISJOINT_EXT)) {
                for (const { query } of pending.splice(0)) context.deleteQuery(query)
              }
              while (pending.length && context.getQueryParameter(pending[0].query, context.QUERY_RESULT_AVAILABLE)) {
                const { query, samples, pass } = pending.shift()
                samples[pass].push(context.getQueryParameter(query, context.QUERY_RESULT) / 1e6)
                context.deleteQuery(query)
              }
            },
            run(pass, render) {
              const query = pending.length < 8 && context.createQuery()
              if (!query) return render()
              context.beginQuery(extension.TIME_ELAPSED_EXT, query)
              try {
                return render()
              } finally {
                context.endQuery(extension.TIME_ELAPSED_EXT)
                pending.push({ query, samples: gpuSamples, pass })
              }
            }
          }
          const renderShadows = renderer.shadowMap.render.bind(renderer.shadowMap)
          renderer.shadowMap.render = (...args) => {
            if (sampleShadow && renderer.shadowMap.enabled &&
                args[0].some((light) => light.shadow.needsUpdate || light.shadow.autoUpdate)) {
              return timer.run('shadow', () => renderShadows(...args))
            }
            return renderShadows(...args)
          }
        }
      }
    } else {
      const renderObject = renderer.renderObject.bind(renderer)
      renderer.renderObject = (...args) => {
        renderObject(...args)
        const [mesh, scene, camera, geometry, , , , , pass] = args
        if (pass !== 'shadow' && !scene.overrideMaterial) recordDraw(camera, geometry, mesh)
      }
    }
    renderer.render = (nextScene, camera) => {
      if (currentCamera || !renderer.domElement.closest('.viewport-scene')) return render(nextScene, camera)
      if (renderer.isWebGLRenderer && skipShaderDiagnostics) renderer.debug.checkShaderErrors = false
      viewportFrames++
      currentCamera = camera
      if (viewRenderer !== renderer) sceneRef = undefined
      viewRenderer = renderer
      viewCamera = camera
      if (updateShadowsAlways) {
        shadowControl ??= nextScene.children.find((object) => object.isDirectionalLight)
        if (shadowControl) shadowControl.shadow.autoUpdate = true
      }
      currentDraws = new Map()
      timer?.poll()
      sampleShadow = Boolean(gpuSamples && viewportFrames % 12 === 6)
      const renderStarted = renderTimes && now()
      if (timer && gpuSamples && viewportFrames % 12 === 0) {
        timer.run('viewport', () => render(nextScene, camera))
      } else {
        render(nextScene, camera)
      }
      if (renderTimes) renderTimes.push(now() - renderStarted)
      if (currentDraws.size || !sceneRef?.deref() || sceneRef.deref() === nextScene) {
        if (sceneRef?.deref() !== nextScene) sceneRef = new WeakRef(nextScene)
        if (marks.wholeSceneReady == null) {
          const ready = sceneSections(nextScene)
          for (const [key, { solids }] of loaded) if (solids === 0) ready.add(key)
          if ([...expectedNear].every((key) => ready.has(key))) marks.nearSceneReady ??= now()
          if (expectedKeys.every((key) => ready.has(key))) marks.wholeSceneReady = now()
        }
        const pending = sceneAfterRender
        if (pending) {
          sceneAfterRender = undefined
          pending({ renderer, camera, draws: currentDraws })
        }
      }
      currentCamera = undefined
    }
  })
  const baseFetch = window.fetch
  window.fetch = async (...args) => {
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url ?? ''
    const isBody = url.includes('/blocks/chunks?')
    const isIndex = url.includes('/blocks/chunk-index?')
    const requestAt = now()
    if (isBody) marks.firstChunksRequest ??= requestAt
    if (isIndex) marks.firstIndexRequest ??= requestAt
    // The first index page can fill the bounded body backlog. Throttle the
    // second body so one successful drain has already made another page eligible.
    const inject = !retryInjected && ((isBody && throttleLane === 'body' &&
      terrainRequests.some(({ lane, status }) => lane === 'body' && status === 200)) ||
      (isIndex && throttleLane === 'index'))
    if (inject) retryInjected = true
    const response = inject
      ? new Response('{}', { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '2' } })
      : await baseFetch(...args)
    if (isBody || isIndex) {
      terrainRequests.push({
        lane: isBody ? 'body' : 'index', started: requestAt, received: now(),
        status: response.status, ...(response.status === 429 && { retryAfter: response.headers.get('Retry-After') })
      })
    }
    if (!response.ok || (!isBody && !isIndex)) return response
    const json = response.json.bind(response)
    response.json = async () => {
      const body = await json()
      if (isIndex) {
        indexPages.push({ started: requestAt, received: now(), size: body.chunks.length, next: body.next })
        for (const { x, y, z, revision } of body.chunks) discovered.set(`${x},${y},${z}`, revision)
        return body
      }
      if (holdNextBody) {
        heldBody = holdNextBody
        holdNextBody = undefined
        await heldBody.promise
      }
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
    constructor(url, protocols) {
      const target = new URL(url, location.href)
      if (legacy && target.pathname.endsWith('/client/ws')) target.searchParams.delete('terrain')
      super(target, protocols)
      const scope = new URL(this.url)
      if (!scope.pathname.endsWith('/client/ws')) return
      const world = scope.searchParams.get('world_id')
      if (!world || world === '1') return
      loaded.clear()
      discovered.clear()
      sceneRef = undefined
    }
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
        const received = now()
        marks.meshRoundTripMs = (marks.meshRoundTripMs ?? 0) + received - submitted
        if (expectedNear.has(key)) nearbyMeshes.add(key)
        completedMeshes.add(key)
        for (const value of Object.values(data)) {
          if (!ArrayBuffer.isView(value) || seenArrays.has(value.buffer)) continue
          seenArrays.add(value.buffer)
          meshReferences.push(new WeakRef(value.buffer))
        }
        for (const [id, edit] of Object.entries(edits)) {
          if (id.startsWith(`${key}/`) && edit.fetched != null && edit.fetched <= submitted) edit.workerDone ??= received
        }
        marks.meshJobs = (marks.meshJobs ?? 0) + 1
        marks.lastMeshResult = received
      })
    }
    postMessage(message, transfer) {
      if (message.chunk?.key) this.job = { key: message.chunk.key, submitted: now() }
      return super.postMessage(message, transfer)
    }
  }
  function raf(time) {
    animationFrames++
    const visible = Number(
      (/Blocks:\s*([\d,]+)/.exec(document.querySelector('.world-footer')?.textContent ?? '')?.[1] ?? '0')
        .replace(/,/g, '')
    )
    if (visible > 0) marks.firstVisible ??= now()
    if (visibleRange && visible > 0) {
      visibleRange.min = Math.min(visibleRange.min, visible)
      visibleRange.max = Math.max(visibleRange.max, visible)
    }
    if (nearbyMeshes.size >= expectedNear.size) marks.nearFramesReady ??= now()
    if (completedMeshes.size >= expectedWhole) marks.wholeFramesReady ??= now()
    if ((marks.firstIndexRequest ?? marks.firstChunksRequest) != null && marks.wholeSceneReady == null) {
      loadingFrames.push(time)
    }
    timestamps?.push(time)
    if (timestamps && time - lastHeapSampleAt >= 500) {
      peakHeapBytes = Math.max(peakHeapBytes, performance.memory?.usedJSHeapSize ?? 0)
      lastHeapSampleAt = time
    }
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
  const write = async ([x, y, z], name) => {
    const key = sectionKey(x, y, z)
    const position = `${x},${y},${z}`
    if (!markerPositions.has(key)) markerPositions.set(key, new Set())
    markerPositions.get(key).add(position)
    const edit = edits[`${key}/${name}`] ??= { started: now(), position, material: name }
    const csrf = document.cookie.match(/(?:^|; )cc_csrf=([^;]+)/)?.[1]
    const response = await fetch(`/api/v1/blocks/${x}/${y}/${z}?world_id=1&dimension=minecraft%3Aoverworld`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ name })
    })
    if (response.ok) edit.responded ??= now()
    return response.status
  }
  window.probe = {
    marks,
    edits,
    indexPages,
    terrainRequests,
    sentinelDraws,
    ready: false,
    holdBody() {
      holdNextBody = Promise.withResolvers()
      oldViewportCanvas = viewRenderer.domElement
    },
    scopeCheck() {
      return { held: Boolean(heldBody), oldViewportDetached: oldViewportCanvas?.isConnected === false }
    },
    releaseBody() {
      heldBody?.resolve()
    },
    hardware,
    validationErrors,
    diagnostics() {
      return { viewportFrames, animationFrames, observedRenderers, hardware, visibility: document.visibilityState,
        canvas: document.querySelector('.viewport-scene canvas')?.outerHTML,
        viewport: document.querySelector('.viewport-scene')?.getBoundingClientRect().toJSON(),
        camera: viewCamera && {
          position: viewCamera.position.toArray(), quaternion: viewCamera.quaternion.toArray(),
          coordinateSystem: viewCamera.coordinateSystem, near: viewCamera.near, far: viewCamera.far
        },
        resources: performance.getEntriesByType('resource').filter(({name}) => /webgpu/i.test(name)).map(({name}) => name),
        status: document.querySelector('.viewport-scene [role=status]')?.textContent }
    },
    loadingCadence() {
      const intervals = loadingFrames.slice(1).map((time, index) => ({
        start: loadingFrames[index], duration: time - loadingFrames[index]
      }))
      const durations = intervals.map(({ duration }) => duration).sort((a, b) => a - b)
      const stalls = intervals.filter(({ duration }) => duration > longFrameMs)
      return {
        n: intervals.length,
        p95: durations[Math.ceil(intervals.length * .95) - 1],
        p99: durations[Math.ceil(intervals.length * .99) - 1],
        max: durations.at(-1),
        longFrames: stalls.length,
        stalls,
        longTasks: loadingTasks.filter(({ start, duration }) =>
          start + duration >= (marks.firstIndexRequest ?? marks.firstChunksRequest)
        )
      }
    },
    renderer() {
      return viewRenderer?.isWebGLRenderer ? 'webgl2'
        : viewRenderer?.backend?.isWebGPUBackend ? 'webgpu' : null
    },
    summaryView() {
      let fadedMeshCount = 0
      sceneRef?.deref()?.traverse((object) => {
        if (object.userData.terrainChunk && !object.userData.blockPickable) fadedMeshCount++
      })
      return {
        position: viewCamera?.position.toArray(),
        projection: viewCamera?.type,
        shadows: viewRenderer?.shadowMap.enabled,
        shadowTerrainDraws,
        fadedMeshCount
      }
    },
    screenPoint([x, y, z]) {
      const point = viewCamera.position.clone().set(x, y, z).project(viewCamera)
      const rect = viewRenderer.domElement.getBoundingClientRect()
      return { x: rect.left + (point.x + 1) * rect.width / 2,
        y: rect.top + (1 - point.y) * rect.height / 2 }
    },
    sampleStart() {
      timestamps = []
      renderTimes = []
      gpuSamples = measureGpuTime ? { viewport: [], shadow: [] } : undefined
      shadowDrawsAtSampleStart = shadowTerrainDraws
      visibleRange = { min: Infinity, max: 0 }
      peakHeapBytes = 0
      lastHeapSampleAt = -Infinity
    },
    sampleEnd() {
      const deltas = timestamps.slice(1).map((time, index) => time - timestamps[index]).sort((a, b) => a - b)
      const percentile = (values, n) => values[Math.max(0, Math.ceil(values.length * n) - 1)]
      const submission = renderTimes.sort((a, b) => a - b)
      renderTimes = null
      const gpu = gpuSamples && Object.fromEntries(Object.entries(gpuSamples).map(([pass, samples]) => {
        samples.sort((a, b) => a - b)
        return [pass, { n: samples.length, p50: percentile(samples, .50), p95: percentile(samples, .95) }]
      }))
      gpuSamples = undefined
      const fps = deltas.length ? deltas.length * 1000 / (timestamps.at(-1) - timestamps[0]) : 0
      timestamps = null
      const visible = visibleRange
      visibleRange = null
      const long = deltas.filter((delta) => delta > longFrameMs)
      const durationMs = deltas.reduce((duration, value) => duration + value, 0)
      const longFrameExcessMs = long.reduce((sum, value) => sum + value - longFrameMs, 0)
      return { n: deltas.length, fps, p50: percentile(deltas, .50), p95: percentile(deltas, .95),
        p99: percentile(deltas, .99),
        renderCpuP50: percentile(submission, .50), renderCpuP95: percentile(submission, .95),
        gpu,
        shadowTerrainDraws: shadowTerrainDraws - shadowDrawsAtSampleStart,
        max: deltas.at(-1), visible, durationMs, longFrames: long.length, longFrameExcessMs, peakHeapBytes }
    },
    summary() {
      meshReferences = meshReferences.filter((ref) => ref.deref())
      const totals = [...loaded.values()].reduce((sum, { solids, air }) => (
        { solids: sum.solids + solids, air: sum.air + air }
      ), { solids: 0, air: 0 })
      const chunks = performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/api/v1/blocks/chunks?'))
      const canvas = document.querySelector('.viewport-scene canvas')
      const renderer = viewRenderer?.isWebGLRenderer ? viewRenderer.getContext() : null
      const debug = renderer?.getExtension('WEBGL_debug_renderer_info')
      const sceneBuffers = new Set()
      const cellBuffers = new Set()
      let indexBytes = 0
      let indexBytesIf32 = 0
      let pickEntries = 0
      sceneRef?.deref()?.traverse((mesh) => {
        if (!mesh.userData.terrainChunk) return
        pickEntries += mesh.userData.blockLookup?.size ?? 0
        const cellBuffer = mesh.userData.blocks?.data?.buffer
        if (cellBuffer) cellBuffers.add(cellBuffer)
        if (mesh.geometry.index) {
          const { array, count } = mesh.geometry.index
          sceneBuffers.add(array.buffer)
          indexBytes += array.byteLength
          indexBytesIf32 += count * Uint32Array.BYTES_PER_ELEMENT
        }
        for (const attribute of Object.values(mesh.geometry.attributes)) {
          sceneBuffers.add(attribute.array.buffer)
        }
      })
      return {
        ...totals, sections: loaded.size, meshResults: completedMeshes.size,
        indexedSections: discovered.size, sceneSections: sceneSections().size,
        cpuGeometryBytes: [...sceneBuffers].reduce((total, buffer) => total + buffer.byteLength, 0),
        indexBytes, indexBytesIf32,
        pickEntries,
        displayedCellBytes: [...cellBuffers].reduce((total, buffer) => total + buffer.byteLength, 0),
        meshOutputBytes: meshReferences.reduce((bytes, ref) => bytes + (ref.deref()?.byteLength ?? 0), 0),
        glBufferBytes: renderer ? uploadedBytes : null,
        atlasBaseRGBABytes: renderer ? atlasBytes : null,
        drawingBuffer: canvas && [canvas.width, canvas.height],
        renderer: debug && renderer.getParameter(debug.UNMASKED_RENDERER_WEBGL),
        chunks: chunks.length, chunkBytes: chunks.reduce((sum, row) => sum + row.encodedBodySize, 0),
        largestChunkBodyBytes: chunks.reduce((max, row) => Math.max(max, row.encodedBodySize), 0)
      }
    },
    landmarks() {
      return new Promise((resolve) => {
        sceneAfterRender = ({ renderer, camera, draws }) => {
          const width = renderer.domElement.width
          const height = renderer.domElement.height
          const context = renderer.isWebGLRenderer ? renderer.getContext() : null
          const copy = context ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })
          if (copy) {
            copy.canvas.width = width
            copy.canvas.height = height
            copy.drawImage(renderer.domElement, 0, 0)
          }
          const points = fixture.landmarks.map(([x, y, z]) => {
            const point = camera.position.clone().set(x, y, z).project(camera)
            const px = Math.round((point.x + 1) * width / 2)
            const py = Math.round((point.y + 1) * height / 2)
            const mesh = draws.get(sectionKey(x, y, z))
            const onScreen = px >= 2 && px < width - 2 && py >= 2 && py < height - 2 &&
              point.z >= (context ? -1 : 0) && point.z <= 1
            if (!onScreen || !mesh) return { x, y, z, onScreen, drawn: Boolean(mesh), magentaPixels: 0,
              ndc: point.toArray() }
            const rgba = copy?.getImageData(px - 2, height - py - 3, 5, 5).data ?? new Uint8Array(5 * 5 * 4)
            if (context) context.readPixels(px - 2, py - 2, 5, 5, context.RGBA, context.UNSIGNED_BYTE, rgba)
            let magentaPixels = 0
            for (let i = 0; i < rgba.length; i += 4) {
              const [red, green, blue] = rgba.subarray(i, i + 3)
              if (red > (lighting ? 24 : 60) && red > green * 1.8 && blue > green * 1.5) magentaPixels++
            }
            return { x, y, z, onScreen, drawn: true, magentaPixels }
          })
          resolve({ projection: camera.type, points })
        }
      })
    },
    async runWriters(iterations, pauseMs, finalMaterial, terminalPoints) {
      const counts = {}
      for (let i = 0; i < iterations; i++) {
        const name = i === iterations - 1 ? finalMaterial : i % 2 ? 'minecraft:emerald_block' : 'minecraft:gold_block'
        const points = i === iterations - 1 ? terminalPoints : fixture.writers
        for (const status of await Promise.all(points.map((point) => write(point, name)))) {
          counts[status] = (counts[status] ?? 0) + 1
        }
        await new Promise((resolve) => setTimeout(resolve, pauseMs))
      }
      return counts
    },
    async runFairness({ durationMs, roundMs }) {
      const started = now()
      const counts = {}
      const submit = async (point, name) => {
        const status = await write(point, name)
        counts[status] = (counts[status] ?? 0) + 1
      }
      const oldUpdate = submit(fixture.sentinels.olderQueue, 'minecraft:diamond_block')
      let rounds = 0
      // Keep at most one write per near lane outstanding. Missed ticks are observable,
      // rather than being replayed as a burst that was never offered on time.
      const offeredRounds = Math.ceil(durationMs / roundMs)
      for (let next = 0; next < offeredRounds;) {
        const remaining = started + next * roundMs - now()
        if (remaining > 0) {
          await new Promise((resolve) => setTimeout(resolve, Math.ceil(remaining)))
          continue
        }
        const elapsed = now() - started
        if (elapsed >= durationMs) break
        const slot = Math.floor(elapsed / roundMs)
        await Promise.all(fixture.writers.map((point) => submit(point, `minecraft:probe_tick_${slot}`)))
        rounds++
        next = slot + 1
      }
      await oldUpdate
      return { started, finished: now(), rounds, offeredRounds, counts }
    },
    clearEdits() {
      for (const key of Object.keys(edits)) delete edits[key]
      markerPositions.clear()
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
  const workerMemory = []
  for (const id of workers) {
    try {
      await cdp('HeapProfiler.collectGarbage', {}, id)
      const usage = await cdp('Runtime.getHeapUsage', {}, id)
      workerMemory.push({ heapBytes: usage.usedSize, backingBytes: usage.backingStorageSize })
    } catch (error) {
      if (workers.has(id)) throw error
    }
  }
  return { heapBytes: memory.usedSize, backingBytes: memory.backingStorageSize, workerMemory, processPss: processMemory() }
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

async function press(code, key = code) {
  await evaluate('document.activeElement?.blur()')
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code, key })
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code, key })
}

async function burst(withZoom, finalMaterial, distant = false) {
  await evaluate('window.probe.clearEdits(); window.probe.sampleStart()')
  const watchesStart = await evaluate('window.probe.marks.watches ?? 0')
  const { rounds, pauseMs } = manifest.writtenBurst
  const terminalPoints = distant ? [...fixture.writers, manifest.olderQueue] : fixture.writers
  const writers = evaluate(`window.probe.runWriters(${rounds}, ${pauseMs}, ${JSON.stringify(finalMaterial)}, ${JSON.stringify(terminalPoints)})`)
  await new Promise((resolve) => setTimeout(resolve, 900))
  const during = await cdp('Runtime.getHeapUsage')
  const duringMemory = { heapBytes: during.usedSize, backingBytes: during.backingStorageSize, processPss: processMemory() }
  if (withZoom) await press('Home')
  const writes = await writers
  const frames = await evaluate('window.probe.sampleEnd()')
  const activeResults = await evaluate('Object.values(window.probe.edits).filter((entry) => entry.workerDone).length')
  await until(`Object.entries(window.probe.edits).filter(([key, edit]) =>
    key.endsWith(${JSON.stringify(`/${finalMaterial}`)}) && edit.workerDone).length === ${terminalPoints.length}`)
  // The worker result is delivered before React commits and Three submits the mesh.
  await delay(600)
  const edits = await evaluate('Object.values(window.probe.edits)')
  const terminal = edits.filter((edit) => edit.material === finalMaterial).map(({ position, responded, drawn, fetched }) => ({
    position,
    responseToDrawMs: responded != null && drawn != null ? Math.max(0, drawn - responded) : null,
    responseToFetchMs: responded != null && fetched != null ? Math.max(0, fetched - responded) : null
  }))
  return {
    writes, frames, duringMemory, activeResults, terminal, fetched: edits.filter((entry) => entry.fetched).length,
    terrainRetargets: (await evaluate('window.probe.marks.watches ?? 0')) - watchesStart,
    workerDone: edits.filter((entry) => entry.workerDone).length,
    firstWorkerMs: Math.min(...edits.filter((entry) => entry.workerDone).map((entry) => entry.workerDone - entry.started))
  }
}

async function loadingReady() {
  await until(`window.probe?.marks.wholeSceneReady && window.probe?.marks.firstTerrainDraw
    && (window.probe.renderer() === 'webgpu' || window.probe.summary().atlasBaseRGBABytes > 0)`)
  await until('performance.now() - window.probe.marks.lastMeshResult > 800')
  const loading = await evaluate('window.probe.marks')
  const indexPages = await evaluate('window.probe.indexPages')
  const sentinelDraws = await evaluate('window.probe.sentinelDraws')
  const terrain = await evaluate('window.probe.summary()')
  assert.equal(terrain.solids, fixture.solids)
  assert.equal(terrain.air, fixture.knownAir)
  assert.equal(terrain.sections, wholeCount)
  assert.equal(terrain.sceneSections, Object.values(fixture.sections).filter(({ solid }) => solid > 0).length)
  const fromWatch = (mark) => loading.watch != null && loading[mark] != null ? loading[mark] - loading.watch : null
  const elapsedMs = {
    firstDraw: fromWatch('firstTerrainDraw'),
    nearScene: fromWatch('nearSceneReady'),
    wholeScene: fromWatch('wholeSceneReady')
  }
  const frames = await evaluate('window.probe.loadingCadence()')
  return { loading, elapsedMs, indexPages, sentinelDraws, terrain, frames }
}

async function captureViewport(label) {
  const { data } = await cdp('Page.captureScreenshot')
  writeFileSync(`${scratch}/${label}.png`, Buffer.from(data, 'base64'))
}

async function measureLoading() {
  const cold = await loadingReady()
  const requests = await evaluate('window.probe.terrainRequests')
  const throttled = requests.filter(({ status }) => status === 429)
  if (throttleLane) {
    assert.equal(throttled.length, 1, 'Exactly one injected terrain response was throttled')
    const [limit] = throttled
    const retry = requests.find(({ lane, started }) => lane === limit.lane && started > limit.started)
    assert.ok(retry?.started >= limit.received + 1995, 'The affected lane respected Retry-After')
    assert.ok(requests.some(({ lane, started }) =>
      lane !== limit.lane && started > limit.received && started < retry.started),
    'The other lane kept making progress during cooldown')
  }
  return { cold, requests, throttled: throttled.length }
}

async function measureScope() {
  const cold = await loadingReady()
  await until('!document.querySelector(".viewport-loading[data-state=open]")')
  assert.ok(cold.terrain.pickEntries > 0, 'The member started with shared owner terrain')
  const signedIn = await fetch(`${web}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: web },
    body: JSON.stringify({ username: 'viewport-owner', password: process.env.PROBE_BROWSER_PASSWORD })
  })
  assert.equal(signedIn.status, 200)
  const cookies = signedIn.headers.getSetCookie().map((cookie) => cookie.split(';')[0])
  const csrf = cookies.find((cookie) => cookie.startsWith('cc_csrf='))?.slice('cc_csrf='.length)
  assert.ok(csrf, 'The isolated owner has a CSRF token')
  const put = (path, body) => fetch(`${web}/api/v1${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: web, Cookie: cookies.join('; '), 'X-CSRF-Token': csrf },
    body: JSON.stringify(body)
  })

  await evaluate('window.probe.holdBody()')
  const position = fixture.writers[0].join('/')
  assert.equal((await put(`/blocks/${position}?world_id=1&dimension=minecraft%3Aoverworld`, {
    name: 'minecraft:diamond_block'
  })).status, 200)
  await until('window.probe.scopeCheck().held')
  assert.equal((await put('/auth/organisation', {
    share_map: false, share_turtles: false, share_control: false
  })).status, 200)
  await until(`window.probe.scopeCheck().oldViewportDetached
    && window.probe.summary().sceneSections === 0
    && document.querySelector('.world-footer')?.textContent.includes('Blocks: 0')
    && !document.querySelector('.viewport-loading[data-state=open]')`)
  await evaluate('window.probe.releaseBody()')
  await delay(1200)
  const after = await evaluate('window.probe.summary()')
  assert.equal(after.sceneSections, 0, 'Late data from the old scope did not draw')
  assert.equal(after.pickEntries, 0, 'Old scope is no longer pickable')
  return { cold, after }
}

async function measureLegacy() {
  await until(`window.probe?.summary().sceneSections === ${wholeCount}
    && !document.querySelector(".viewport-loading[data-state=open]")`)
  const terrain = await evaluate('window.probe.summary()')
  assert.equal(terrain.chunks, 0, 'Legacy snapshots do not fetch versioned sections')
  assert.equal(terrain.pickEntries, fixture.solids)
  await selectFilter()
  await until('window.probe.summaryView().fadedMeshCount > 0')
  return { terrain, filtered: await evaluate('window.probe.summaryView()') }
}

async function measureFit() {
  const cold = await loadingReady()
  await press('Home')
  await delay(900)
  await captureViewport('perspective-fit')
  const perspectiveFit = await evaluate('window.probe.landmarks()')
  const zoomOut = () => cdp('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x: 440, y: 270, deltaX: 0, deltaY: 30
  })
  await zoomOut()
  await delay(250)
  const perspectiveZoom = await evaluate('window.probe.landmarks()')
  await press('Numpad5', '5')
  await press('Home')
  await delay(900)
  await captureViewport('orthographic-fit')
  const orthographicFit = await evaluate('window.probe.landmarks()')
  await zoomOut()
  await delay(250)
  const orthographicZoom = await evaluate('window.probe.landmarks()')
  assert.equal(perspectiveFit.projection, 'PerspectiveCamera')
  assert.equal(orthographicFit.projection, 'OrthographicCamera')
  const visible = ({ points }) => points.every(({ onScreen, drawn, magentaPixels }) =>
    onScreen && drawn && magentaPixels > 0)
  const visibility = {
    perspectiveFit, orthographicFit, perspectiveZoom, orthographicZoom,
    fitPassed: [perspectiveFit, orthographicFit].every(visible),
    zoomPassed: [perspectiveZoom, orthographicZoom].every(visible)
  }
  return { cold, visibility }
}

async function turnOffWebGPU() {
  await evaluate(`document.querySelector('button[aria-label="World settings"]').click()`)
  await until(`document.querySelector('.world-settings')`)
  const clicked = await evaluate(`(() => {
    const option = [...document.querySelectorAll('.world-settings label')]
      .find(label => label.textContent.includes('Use WebGPU (experimental)'))?.querySelector('input')
    if (!option?.checked) return false
    option.click()
    return !option.checked
  })()`)
  assert.ok(clicked, 'World settings switched off the opt-in backend')
  await until(`window.probe.renderer() === 'webgl2' && !document.querySelector(".viewport-scene [role=status]")`)
  // Fiber releases its resources after the canvas has already switched over.
  await delay(800)
  assert.deepEqual([...browserErrors].filter((message) => !/status of (401|404)\b/.test(message)), [])
}

async function measureRenderer() {
  await until('document.querySelector(".viewport-scene canvas")')
  await cdp('Page.bringToFront')
  await evaluate('window.dispatchEvent(new Event("resize"))')
  await until('window.probe.renderer()', 15000)
  if (expectFallback) {
    assert.equal(await evaluate('window.probe.renderer()'), 'webgl2')
    const message = await evaluate('document.querySelector(".viewport-scene [role=status]")?.textContent')
    assert.match(message, /Using WebGL 2/)
    await until('window.probe.marks.firstTerrainDraw')
    await turnOffWebGPU()
    return { backend: 'webgl2', fallback: message }
  }
  assert.equal(await evaluate('window.probe.renderer()'), backend,
    `Requested ${backend} using the normal viewport: ${await evaluate('document.querySelector(".viewport-scene [role=status]")?.textContent')}`)
  const cold = await loadingReady()
  const hardware = await evaluate('window.probe.hardware')
  if (backend === 'webgpu') assert.equal(hardware.isFallbackAdapter, false, 'Native hardware adapter')
  await captureViewport('initial')
  const initial = await evaluate('window.probe.landmarks()')
  assert.ok(initial.points[0].magentaPixels > 0, `Local landmark: ${JSON.stringify(initial)}`)
  const view = await evaluate('window.probe.summaryView()')
  const [x, top, z] = fixture.landmarks[0]
  const pointer = await evaluate(`window.probe.screenPoint(${JSON.stringify([x, top, z])})`)
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer })
  await until(`document.querySelector('.block-tooltip:not([hidden])')?.dataset.block === '${x},${Math.floor(top)},${z}'`)
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  const memory = await heap()
  const stationary = await idle()
  const jobs = await evaluate('window.probe.marks.meshJobs')
  await selectFilter()
  await until(`window.probe.marks.meshJobs > ${jobs} && performance.now() - window.probe.marks.lastMeshResult > 800`)
  const filteredView = await evaluate('window.probe.summaryView()')
  assert.ok(filteredView.fadedMeshCount > 0, 'Filter produces the see-through terrain layer')
  await captureViewport('filtered')
  const filteredMemory = await heap()
  const filtered = await idle()
  const movingUpdates = await burst(true, 'minecraft:redstone_block')
  assert.equal(movingUpdates.writes[200], manifest.writtenBurst.rounds * fixture.writers.length)
  assert.ok(movingUpdates.terminal.every(({ responseToDrawMs }) => responseToDrawMs != null),
    'All terminal edits reached a viewport draw')
  if (backend === 'webgpu') await turnOffWebGPU()
  const validationErrors = await evaluate('window.probe.validationErrors')
  assert.deepEqual(validationErrors, [])
  return {
    backend, lighting, updateShadowsAlways, hardware, cold, view, initial, memory, stationary, filtered,
    filteredView, filteredMemory, movingUpdates, afterUpdates: await evaluate('window.probe.summaryView()')
  }
}

async function measureProfile(signedOut) {
  const cold = await loadingReady()
  let warm
  let visibility
  if (fixture.wide) {
    const initial = await evaluate('window.probe.landmarks()')
    assert.ok(initial.points[0].magentaPixels > 0, `Local landmark positive control: ${JSON.stringify(initial)}`)
    await evaluate('window.probe.beginWarmReload = true')
    await cdp('Page.reload')
    await until('window.probe?.ready && !window.probe.beginWarmReload')
    warm = await loadingReady()
    visibility = { initial }
  }
  const memoryBefore = await heap()
  const terrain = await evaluate('window.probe.summary()')
  const off = { memory: memoryBefore, terrain, idle: await idle(),
    stationary: await burst(false, 'minecraft:diamond_block', fixture.wide) }
  const jobsBeforeFilter = await evaluate('window.probe.marks.meshJobs')
  await selectFilter()
  await until(`window.probe.marks.meshJobs > ${jobsBeforeFilter}
    && performance.now() - window.probe.marks.lastMeshResult > 800`)
  const onMemory = await heap()
  const on = { memory: onMemory, terrain: await evaluate('window.probe.summary()'), idle: await idle(),
    stationary: await burst(false, 'minecraft:lapis_block'), zoom: await burst(true, 'minecraft:redstone_block') }
  const writeCount = manifest.writtenBurst.rounds * fixture.writers.length
  assert.equal(off.stationary.writes[200], writeCount + Number(fixture.wide))
  assert.equal(on.stationary.writes[200], writeCount)
  assert.equal(on.zoom.writes[200], writeCount)
  assert.equal(on.terrain.solids, fixture.solids)
  if (fixture.wide) {
    // Pixel reads run after cadence scoring. Clear the filter to give all landmarks the same material.
    await evaluate(`[...document.querySelectorAll('.block-type-filter button')].find(b => b.textContent === 'Show all blocks').click()`)
    await until('performance.now() - window.probe.marks.lastMeshResult > 800')
    await press('Home')
    await delay(900)
    visibility.perspectiveFit = await evaluate('window.probe.landmarks()')
    await press('Numpad5', '5')
    await press('Home')
    await delay(900)
    visibility.orthographicFit = await evaluate('window.probe.landmarks()')
    assert.equal(visibility.perspectiveFit.projection, 'PerspectiveCamera')
    assert.equal(visibility.orthographicFit.projection, 'OrthographicCamera')
    visibility.fitPassed = [visibility.perspectiveFit, visibility.orthographicFit].every(
      ({ points }) => points.every(({ onScreen, drawn, magentaPixels }) => onScreen && drawn && magentaPixels > 0)
    )
  } else {
    assert.equal(on.zoom.frames.visible.max, fixture.solids, 'Frame the whole discovered smoke fixture during updates')
  }
  await evaluate(`document.querySelector(${JSON.stringify(`[aria-label="Worlds and servers: ${fixture.name}"]`)}).click()`)
  await until(`[...document.querySelectorAll('[aria-label="Available worlds"] button')].some(b => b.textContent.includes('Empty control'))`)
  await evaluate(`[...document.querySelectorAll('[aria-label="Available worlds"] button')].find(b => b.textContent.includes('Empty control')).click()`)
  await until(`document.querySelector('[aria-label="Worlds and servers: Empty control"]')
    && document.querySelector('.world-footer')?.textContent.includes('Blocks: 0')`)
  await delay(900)
  const empty = { memory: await heap(), terrain: await evaluate('window.probe.summary()') }
  assert.equal(empty.terrain.sceneSections, 0, 'World switch has no original terrain meshes')
  const disk = await evaluate('window.probe.diskRoundTrip()')
  assert.ok(disk.hit && disk.staleMiss, 'IndexedDB positive and version-mismatch controls')
  return { signedOut, cold, warm, off, on, visibility, empty, disk }
}

function replaySummary(primary, secondary) {
  const requestUsage = {}
  for (const lane of ['index', 'body']) {
    const requests = [primary, secondary].flatMap(({ origin, requests }) =>
      requests.filter((row) => row.lane === lane).map((row) => ({ ...row, at: origin + row.started }))
    ).sort((a, b) => a.at - b.at)
    let first = 0
    let peakMinute = 0
    for (const [index, last] of requests.entries()) {
      while (last.at - requests[first].at >= 60000) first++
      peakMinute = Math.max(peakMinute, index - first + 1)
    }
    requestUsage[lane] = { count: requests.length, peakMinute, throttled: requests.filter(({ status }) => status === 429).length }
  }
  const newestResponseByPosition = new Map()
  for (const edit of primary.edits) {
    if (edit.responded != null) {
      newestResponseByPosition.set(edit.position, Math.max(newestResponseByPosition.get(edit.position) ?? 0, edit.responded))
    }
  }
  const outcomes = { submittedToDraw: 0, supersededWithoutObservedDraw: 0, rejected: 0, unresolved: 0 }
  for (const edit of primary.edits) {
    if (edit.responded == null) outcomes.rejected++
    else if (edit.drawn != null) outcomes.submittedToDraw++
    else if (newestResponseByPosition.get(edit.position) > edit.responded) outcomes.supersededWithoutObservedDraw++
    else outcomes.unresolved++
  }
  const firstPageStart = primary.pages[0]?.started
  const latePageDraw = primary.draws.latePage
  const olderUpdate = primary.edits.find(({ material }) => material === 'minecraft:diamond_block')
  return {
    outcomes, requestUsage,
    latePageDrawMs: firstPageStart != null && latePageDraw != null ? latePageDraw - firstPageStart : null,
    olderUpdateResponseToDrawMs: olderUpdate?.drawn != null && olderUpdate.responded != null
      ? Math.max(0, olderUpdate.drawn - olderUpdate.responded)
      : null
  }
}

async function measureFairness() {
  assert.equal(manifest.fairness.tabs, 2, 'This replay uses two tabs in one session')
  await until(`document.cookie.includes('cc_csrf=') && window.probe?.ready`)
  const { promise: bodyObserved, resolve: bodySeen } = Promise.withResolvers()
  const requests = new Map()
  let networkEvents = 0
  const other = await connectDebugger(({ method, params }) => {
    if (method === 'Network.requestWillBeSent') {
      networkEvents++
      const { requestId, request: { url }, wallTime } = params
      const lane = url.includes('/blocks/chunks?') ? 'body' : url.includes('/blocks/chunk-index?') ? 'index' : null
      if (lane) requests.set(requestId, { lane, started: wallTime * 1000 })
    } else if (method === 'Network.responseReceived') {
      const row = requests.get(params.requestId)
      if (!row) return
      const { status, headers } = params.response
      row.status = status
      if (status === 429) row.retryAfter = Object.entries(headers).find(([key]) => key.toLowerCase() === 'retry-after')?.[1]
      if (row.lane === 'body' && status === 200) bodySeen()
    }
  })
  try {
    await other.command('Page.enable')
    await other.command('Network.enable')
    await other.command('Page.navigate', { url: web })
    // Prime the second viewport while visible: the baseline only subscribes
    // to terrain after its initial camera frame has run.
    await other.command('Page.bringToFront')
    const { durationMs, responseToPresentationDeadlineMs } = manifest.fairness
    await evaluate(`window.probe.runFairness(${JSON.stringify(manifest.fairness)}).then(
      result => { window.probe.replay = result },
      error => { window.probe.replayError = String(error) }
    ); true`)
    const deadline = new AbortController()
    try {
      const sawBody = await Promise.race([bodyObserved.then(() => true), delay(20000, false, { signal: deadline.signal })])
      if (!sawBody) {
        const diagnostics = await other.command('Runtime.evaluate', {
          expression: `({
            visibility: document.visibilityState, ready: document.readyState,
            terrainRequests: performance.getEntriesByType('resource').filter(({name}) =>
              name.includes('/blocks/chunks?')).length
          })`,
          returnByValue: true
        })
        assert.fail(`No second-tab body observed: ${JSON.stringify({
          networkEvents, requests: [...requests.values()], state: diagnostics.result.value
        })}`)
      }
    } finally {
      deadline.abort()
    }
    await cdp('Page.bringToFront')
    await until('window.probe.replay || window.probe.replayError', durationMs + 15000)
    const replayError = await evaluate('window.probe.replayError')
    if (replayError) throw new Error(replayError)
    // Bound post-burst observation separately from the scored steady writer window.
    await delay(responseToPresentationDeadlineMs)
    const primary = await evaluate(`({
      origin: performance.timeOrigin, marks: window.probe.marks, pages: window.probe.indexPages,
      draws: window.probe.sentinelDraws, requests: window.probe.terrainRequests,
      duration: window.probe.replay, edits: Object.values(window.probe.edits)
    })`)
    // CDP wallTime is already absolute, unlike performance.now in the first tab.
    const secondary = { origin: 0, requests: [...requests.values()] }
    return { replay: { primary, secondary, summary: replaySummary(primary, secondary) } }
  } finally {
    await other.close()
  }
}

try {
  await cdp('Page.enable')
  if (mode === 'renderer' || mode === 'loading' || mode === 'scope') {
    await cdp('Runtime.enable')
    await cdp('Log.enable')
  }
  await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
  await cdp('Emulation.setDeviceMetricsOverride', manifest.viewport)
  const options = { rendererMode: mode === 'renderer', backend, lighting, updateShadowsAlways, measureGpuTime,
    throttleLane, skipShaderDiagnostics, legacy: mode === 'legacy' }
  const source = `(${installProbe})(${JSON.stringify(fixturePack)},${JSON.stringify(fixture)},${manifest.comparison.longFrameMs},${JSON.stringify(options)})`
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source })
  await cdp('Page.navigate', { url: web })
  await cdp('Page.bringToFront')
  await until(`window.probe?.ready && document.querySelector('#login-controls form')`)
  // The app may open the pack catalog before the seed transaction on first boot.
  await cdp('Page.reload')
  await until(`performance.getEntriesByType('navigation')[0]?.type === 'reload'
    && window.probe?.ready && document.querySelector('#login-controls form')`)
  const signedOut = await heap()
  if (profileLoad) {
    await cdp('Performance.enable')
    await cdp('Profiler.enable')
    await cdp('Profiler.setSamplingInterval', { interval: 1000 })
    await cdp('Profiler.start')
  }
  await evaluate(`(() => {
    const form = document.querySelector('#login-controls form')
    form.elements.namedItem('username').value = 'viewport-probe'
    form.elements.namedItem('password').value = ${JSON.stringify(process.env.PROBE_BROWSER_PASSWORD)}
    form.requestSubmit()
  })()`)
  const result = mode === 'fairness' ? await measureFairness()
    : mode === 'renderer' ? await measureRenderer()
    : mode === 'scope' ? await measureScope()
    : mode === 'legacy' ? await measureLegacy()
    : mode === 'fit' ? await measureFit()
    : mode === 'loading' ? await measureLoading() : await measureProfile(signedOut)
  if (profileLoad) {
    const { profile } = await cdp('Profiler.stop')
    const { metrics } = await cdp('Performance.getMetrics')
    writeFileSync(`${scratch}/startup.cpuprofile`, JSON.stringify(profile))
    writeFileSync(`${scratch}/startup-clock.json`, JSON.stringify(metrics))
  }
  console.log(JSON.stringify({
    fixture: { name: fixture.name, sections: wholeCount, nearbySections: fixture.nearKeys.length,
      solids: fixture.solids, knownAir: fixture.knownAir },
    sampling: { application: process.env.PROBE_APPLICATION, chromium: (await cdp('Browser.getVersion')).product,
      viewport: manifest.viewport, syntheticWriters: fixture.writers.length, manifestSha256: sha256(manifestBytes),
      packSha256: sha256(packBytes) },
    mode, ...result, ...(mode === 'renderer' && { browserErrors: [...browserErrors] })
  }))
  if (process.env.PROBE_EXPECT_WIDE_VISIBLE === '1') {
    assert.equal(result.visibility?.fitPassed, true, 'Wide Fit landmark readbacks in both projections')
    if (mode === 'fit') assert.equal(result.visibility.zoomPassed, true, 'Wide zoom-out in both projections')
  }
} catch (error) {
  if (mode === 'renderer') {
    const validationErrors = await evaluate('window.probe?.validationErrors').catch(() => [])
    if (validationErrors?.length) console.error(validationErrors.join('\n'))
    console.error(await evaluate('window.probe?.diagnostics()').catch(() => null))
    await captureViewport('failure').catch(() => {})
  }
  if (browserErrors.size) console.error([...browserErrors].join('\n'))
  throw error
} finally {
  await main.close()
}
