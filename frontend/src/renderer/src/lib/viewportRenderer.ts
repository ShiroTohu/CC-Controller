import type { RootState } from '@react-three/fiber'
import type { WebGPURenderer } from 'three/webgpu'

type WebGPUMaterials = typeof import('./viewportWebGPUMaterials')
const webGPUMaterials = new WeakMap<object, WebGPUMaterials>()

export function selectWebGPUMaterials(state: RootState): WebGPUMaterials | undefined {
  return webGPUMaterials.get(state.gl)
}

export async function createWebGPURenderer(
  canvas: HTMLCanvasElement,
  onLost: () => void
): Promise<{ renderer: WebGPURenderer; dispose: () => void }> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter || adapter.info.isFallbackAdapter) {
    throw new Error('No hardware WebGPU adapter is available.')
  }

  const [{ WebGPURenderer }, materials] = await Promise.all([
    import('three/webgpu'),
    import('./viewportWebGPUMaterials')
  ])
  const device = await adapter.requestDevice()
  // R3F handles presentation itself and needs the same canvas for its pointer events.
  let renderer: WebGPURenderer | undefined
  try {
    renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, device })
    const markDeviceLost = renderer.onDeviceLost.bind(renderer)
    renderer.onDeviceLost = (info) => {
      if (info.reason === 'destroyed') return
      markDeviceLost(info)
      onLost()
    }
    await renderer.init()
    if (!('isWebGPUBackend' in renderer.backend)) {
      throw new Error('Three.js did not initialize its WebGPU backend.')
    }
    webGPUMaterials.set(renderer, materials)
    const initialized = renderer
    let disposed = false
    const dispose = (): void => {
      if (disposed) return
      disposed = true
      initialized.dispose()
      device.destroy()
    }
    // Fiber calls this teardown hook after unmounting the scene and its materials.
    Object.assign(initialized, { forceContextLoss: dispose })
    return { renderer: initialized, dispose }
  } catch (error) {
    renderer?.dispose()
    device.destroy()
    throw error
  }
}
