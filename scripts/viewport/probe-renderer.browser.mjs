import {
  BoxGeometry, Color, Mesh, MeshBasicMaterial, NoToneMapping, PerspectiveCamera, Scene,
  SRGBColorSpace, WebGLRenderer
} from 'three'
import { WebGPURenderer } from 'three/webgpu'

const width = 640
const height = 360
const frameCount = 120
const warmupCount = 24
const snapshotFrames = [0, 40, 80]
const background = '#172236'
const powerPreference = 'high-performance'
const palette = ['#a59381', '#846550', '#bfad92', '#829582']

function sceneFixture() {
  const scene = new Scene()
  scene.background = new Color(background)
  const geometry = new BoxGeometry(1.4, 1, 1.4)
  const materials = palette.map((color) => new MeshBasicMaterial({ color }))
  for (let z = 0; z < 12; z++) {
    for (let x = 0; x < 12; x++) {
      const column = new Mesh(geometry, materials[(x * 3 + z * 5) % materials.length])
      column.scale.y = 1 + ((x * 13 + z * 7) % 8) * 0.5
      column.position.set((x - 5.5) * 1.65, column.scale.y / 2, (z - 5.5) * 1.65)
      scene.add(column)
    }
  }
  return scene
}

function setCameraFrame(camera, frame) {
  const angle = frame * Math.PI * 2 / frameCount
  camera.position.set(Math.sin(angle) * 27, 15 + 2 * Math.sin(2 * angle), Math.cos(angle) * 27)
  camera.lookAt(0, 1.5, 0)
}

function difference(left, right) {
  let changed = 0
  let absoluteError = 0
  for (let i = 0; i < left.length; i += 4) {
    const red = Math.abs(left[i] - right[i])
    const green = Math.abs(left[i + 1] - right[i + 1])
    const blue = Math.abs(left[i + 2] - right[i + 2])
    absoluteError += red + green + blue
    if (Math.max(red, green, blue) > 2) changed++
  }
  return {
    percentPixelsDifferingByMoreThanTwo: changed * 100 / (left.length / 4),
    meanAbsoluteChannelError: absoluteError / (left.length * 3 / 4)
  }
}

function benchmark(renderer, scene, camera) {
  return new Promise((resolve, reject) => {
    let frame = -warmupCount
    let previous
    const durations = []
    const tick = (time) => {
      try {
        setCameraFrame(camera, frame)
        renderer.render(scene, camera)
        if (frame > 0) durations.push(time - previous)
        previous = time
        if (frame++ < frameCount) {
          requestAnimationFrame(tick)
          return
        }
        const elapsed = durations.reduce((sum, value) => sum + value, 0)
        durations.sort((a, b) => a - b)
        const percentile = (p) => durations[Math.ceil(p * durations.length) - 1]
        resolve({
          intervals: durations.length,
          fps: 1000 * durations.length / elapsed,
          medianMs: percentile(0.5),
          p95Ms: percentile(0.95),
          p99Ms: percentile(0.99)
        })
      } catch (error) {
        reject(error)
      }
    }
    requestAnimationFrame(tick)
  })
}

function describeAdapter(info = {}) {
  return {
    vendor: info.vendor,
    architecture: info.architecture,
    device: info.device,
    description: info.description,
    fallback: info.isFallbackAdapter
  }
}

async function run(requested, scene, camera, reference) {
  const result = { requested, verified: false }
  const canvas = document.createElement('canvas')
  const options = { canvas, antialias: false, alpha: false, powerPreference }
  const capture = document.createElement('canvas')
  capture.width = width
  capture.height = height
  const pixels = capture.getContext('2d', { willReadFrequently: true })
  const snapshot = () => {
    pixels.drawImage(canvas, 0, 0)
    return pixels.getImageData(0, 0, width, height).data
  }
  let renderer
  let device
  try {
    if (requested === 'webgl2') {
      renderer = new WebGLRenderer(options)
    } else if (requested === 'forced-fallback-control') {
      renderer = new WebGPURenderer({ ...options, forceWebGL: true })
      await renderer.init()
    } else {
      result.api = { secureContext: isSecureContext, navigatorGpu: Boolean(navigator.gpu) }
      const adapterOptions = { powerPreference }
      const defaultAdapter = await navigator.gpu?.requestAdapter(adapterOptions)
      result.defaultAdapter = defaultAdapter ? describeAdapter(defaultAdapter.info) : null
      const softwareAdapter = defaultAdapter ? null : await navigator.gpu?.requestAdapter({
        ...adapterOptions, forceFallbackAdapter: true
      })
      result.explicitFallbackAdapter = softwareAdapter ? describeAdapter(softwareAdapter.info) : null
      const adapter = defaultAdapter ?? softwareAdapter
      if (adapter) device = await adapter.requestDevice()
      // Without a device, allow automatic fallback and identify what actually initializes.
      renderer = new WebGPURenderer({ ...options, device })
      await renderer.init()
    }

    const context = renderer.getContext()
    const webgl2 = context instanceof WebGL2RenderingContext
    const webgpu = typeof GPUCanvasContext !== 'undefined' && context instanceof GPUCanvasContext
    result.backend = webgpu && renderer.backend?.isWebGPUBackend ? 'WebGPU' : webgl2 ? 'WebGL2' : 'unknown'
    result.threeRenderer = renderer.isWebGPURenderer ? 'WebGPURenderer' : 'WebGLRenderer'
    result.threeBackend = renderer.backend?.constructor.name
    result.threeWebGPUBackend = renderer.backend?.isWebGPUBackend === true
    result.webglVersion = webgl2 ? context.getParameter(context.VERSION) : undefined
    const debug = webgl2 && context.getExtension('WEBGL_debug_renderer_info')
    result.webglUnmaskedRenderer = debug ? context.getParameter(debug.UNMASKED_RENDERER_WEBGL) : undefined
    if (requested === 'forced-fallback-control')
      return { ...result, detectedFallback: webgl2 && !result.threeWebGPUBackend }
    if (result.backend !== (requested === 'webgpu' ? 'WebGPU' : 'WebGL2')) return result

    document.body.appendChild(canvas)
    renderer.setPixelRatio(1)
    renderer.setSize(width, height)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = NoToneMapping
    const empty = new Scene()
    empty.background = scene.background
    setCameraFrame(camera, 0)
    renderer.render(empty, camera)
    const clear = snapshot()
    result.blankCornerRgba = [...clear.slice(0, 4)]
    result.blankNonuniform = difference(clear, new Uint8ClampedArray(clear.length).map((_, i) => clear[i % 4]))

    result.poses = snapshotFrames.map((frame) => {
      setCameraFrame(camera, frame)
      renderer.render(scene, camera)
      const image = snapshot()
      const againstBlank = difference(clear, image)
      if (webgl2) reference.set(frame, image)
      return {
        frame,
        drawCalls: webgl2 ? renderer.info.render.calls : renderer.info.render.drawCalls,
        againstBlank,
        againstWebGL2: webgpu ? difference(reference.get(frame), image) : undefined
      }
    })
    result.verified = result.blankNonuniform.percentPixelsDifferingByMoreThanTwo === 0 &&
      result.blankCornerRgba.every((channel, i) => Math.abs(channel - [23, 34, 54, 255][i]) <= 2) &&
      result.poses.every(({ drawCalls, againstBlank, againstWebGL2 }) =>
        drawCalls > 0 && againstBlank.percentPixelsDifferingByMoreThanTwo > 10 &&
        (!againstWebGL2 || (againstWebGL2.percentPixelsDifferingByMoreThanTwo <= 0.5 &&
          againstWebGL2.meanAbsoluteChannelError <= 0.25)))
    if (result.verified) result.frameCadence = await benchmark(renderer, scene, camera)
  } catch (error) {
    result.verified = false
    result.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  } finally {
    if (renderer?.hasInitialized?.() !== false) renderer?.dispose()
    if (renderer?.isWebGLRenderer) renderer.forceContextLoss()
    device?.destroy()
    canvas.remove()
  }
  return result
}

window.rendererProbe = async () => {
  const scene = sceneFixture()
  const camera = new PerspectiveCamera(55, width / height, 0.1, 100)
  const reference = new Map()
  const configuration = {
    width, height, dpr: 1, warmupCount, frameCount, meshes: scene.children.length, powerPreference,
    visibilityState: document.visibilityState
  }
  const webgl2 = await run('webgl2', scene, camera, reference)
  if (!webgl2.verified) return { configuration, webgl2, webgpu: 'Skipped: WebGL2 positive control failed' }
  const webgpu = await run('webgpu', scene, camera, reference)
  const forcedFallback = await run('forced-fallback-control', scene, camera, reference)
  return { configuration, webgl2, webgpu, forcedFallback }
}
