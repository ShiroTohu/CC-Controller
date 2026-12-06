import { Canvas } from '@react-three/fiber'
import type { CanvasProps } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useState } from 'react'
import { WebGPUCoordinateSystem } from 'three'
import type { OrthographicCamera, PerspectiveCamera } from 'three'
import { setCameraRay } from '../lib/cameraRay'
import { createWebGPURenderer } from '../lib/viewportRenderer'

export function ViewportCanvas({
  useWebGPU,
  ...props
}: CanvasProps & { useWebGPU: boolean }): React.JSX.Element {
  return useWebGPU ? <ExperimentalCanvas {...props} /> : <Canvas {...props} data-backend="webgl2" />
}

function ExperimentalCanvas(props: CanvasProps): React.JSX.Element {
  const [failure, setFailure] = useState('')
  if (failure) {
    return (
      <>
        <Canvas {...props} data-backend="webgl2" />
        <div className="manual-control-status" role="status">
          {failure} Using WebGL 2.
        </div>
      </>
    )
  }
  return <NativeCanvas {...props} onFailure={setFailure} />
}

function NativeCanvas({
  onFailure,
  onCreated,
  ...props
}: CanvasProps & {
  onFailure: (message: string) => void
}): React.JSX.Element {
  const startup = useMemo(() => {
    let generation = 0
    let pending: Promise<Awaited<ReturnType<typeof createWebGPURenderer>>['renderer']> | undefined
    let disposeBeforeMount: (() => void) | undefined
    const abandoned = new Promise<never>(() => {})
    return {
      activate() {
        return () => {
          generation++
          disposeBeforeMount?.()
          disposeBeforeMount = undefined
          pending = undefined
        }
      },
      mounted() {
        disposeBeforeMount = undefined
      },
      create({ canvas }: { canvas: EventTarget }) {
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Expected a viewport canvas.')
        const started = generation
        pending ??= createWebGPURenderer(canvas, () => {
          if (started === generation) onFailure('WebGPU device lost.')
        }).then(
          (result) => {
            if (started !== generation) {
              result.dispose()
              return abandoned
            }
            disposeBeforeMount = result.dispose
            return result.renderer
          },
          (error: unknown) => {
            if (started === generation)
              onFailure(error instanceof Error ? error.message : String(error))
            // A canvas that has been bound to WebGPU cannot be reused by WebGL.
            return abandoned
          }
        )
        return pending
      }
    }
  }, [onFailure])
  useLayoutEffect(() => startup.activate(), [startup])
  return (
    <Canvas
      {...props}
      gl={startup.create}
      data-backend="webgpu"
      onCreated={(state) => {
        startup.mounted()
        // Concurrent R3F configuration during async renderer startup can replace the
        // initial camera after the size has already been set.
        const camera = state.camera as PerspectiveCamera
        if (camera.isPerspectiveCamera && camera.aspect === 0) {
          camera.aspect = state.size.width / state.size.height
          camera.updateProjectionMatrix()
        }
        const compute = state.events.compute
        if (compute) {
          state.setEvents({
            compute(event, root, previous) {
              compute(event, root, previous)
              const active = root.camera as OrthographicCamera
              if (
                active.isOrthographicCamera &&
                active.coordinateSystem === WebGPUCoordinateSystem
              ) {
                setCameraRay(root.raycaster, root.pointer, active)
              }
            }
          })
        }
        onCreated?.(state)
      }}
    />
  )
}
