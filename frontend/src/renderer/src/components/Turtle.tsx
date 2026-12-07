import { Component, Suspense, useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { Html, useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Box3, Mesh, Vector3 } from 'three'
import type { Group } from 'three'
import type { ComputerData } from '../lib/worldState'
import type { SelectionModifiers } from '../lib/deviceSelection'
import { TURTLE_MODEL_YAW, turtleHeadingYaw } from '../lib/turtleOrientation'
import { smoothTurtleAxis } from '../lib/turtleMotion'
import modelUrl from '../assets/models/turtle.glb?url'

type TurtleShadows = { shadows: boolean; onShadowChange?: () => void }
export const TURTLE_LABEL_HEIGHT = 0.8

function FallbackBody({ shadows, onShadowChange }: TurtleShadows): React.JSX.Element {
  useLayoutEffect(() => {
    if (!shadows) return
    onShadowChange?.()
    return onShadowChange
  }, [shadows, onShadowChange])
  return (
    <mesh castShadow={shadows} receiveShadow={shadows}>
      <boxGeometry args={[0.9, 0.9, 0.9]} />
      <meshStandardMaterial color="#d4a855" />
    </mesh>
  )
}

class ModelBoundary extends Component<
  { children: ReactNode } & TurtleShadows,
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  render(): ReactNode {
    return this.state.failed
      ? <FallbackBody shadows={this.props.shadows} onShadowChange={this.props.onShadowChange} />
      : this.props.children
  }
}

function TurtleBody({ shadows, onShadowChange }: TurtleShadows): React.JSX.Element {
  // This asset is uncompressed; do not initialize unused WASM decoders or
  // weaken the page's script-src policy just to load it.
  const { scene } = useGLTF(modelUrl, false, false)
  const model = useMemo(() => {
    const clone = scene.clone(true)
    const bounds = new Box3().setFromObject(clone)
    const size = bounds.getSize(new Vector3())
    const center = bounds.getCenter(new Vector3())
    return { clone, scale: 0.9 / Math.max(size.x, size.y, size.z), center }
  }, [scene])
  useLayoutEffect(() => {
    model.clone.traverse((part) => {
      if (part instanceof Mesh) part.castShadow = part.receiveShadow = shadows
    })
    if (!shadows) return
    onShadowChange?.()
    return onShadowChange
  }, [model, onShadowChange, shadows])

  return (
    <group scale={model.scale} rotation={[0, TURTLE_MODEL_YAW, 0]}>
      <primitive object={model.clone} position={model.center.clone().negate()} dispose={null} />
    </group>
  )
}

/** Shared normalized asset; each view gets its own clone without disposing cached resources. */
export function TurtleModel({
  shadows = false,
  onShadowChange
}: Partial<TurtleShadows>): React.JSX.Element {
  return (
    <ModelBoundary shadows={shadows} onShadowChange={onShadowChange}>
      <Suspense fallback={<FallbackBody shadows={shadows} onShadowChange={onShadowChange} />}>
        <TurtleBody shadows={shadows} onShadowChange={onShadowChange} />
      </Suspense>
    </ModelBoundary>
  )
}

export function Turtle({
  computer,
  live,
  selected,
  onSelect,
  onFocus,
  interactive = true,
  showLabel = true,
  tickSpeed = 20,
  renderedPositions,
  shadows = false,
  onShadowChange
}: {
  computer: ComputerData
  live: boolean
  selected: boolean
  onSelect: (modifiers?: SelectionModifiers) => void
  onFocus: () => void
  interactive?: boolean
  showLabel?: boolean
  tickSpeed?: number
  renderedPositions?: Map<number, Vector3>
  shadows?: boolean
  onShadowChange?: () => void
}): React.JSX.Element {
  const online = live && computer.online
  const heading = useRef<Group>(null)
  const body = useRef<Group>(null)
  const initialPosition = useRef(new Vector3(computer.x, computer.y, computer.z))
  const velocity = useRef(new Vector3())
  const target = useRef(new Vector3(computer.x, computer.y, computer.z))
  target.current.set(computer.x, computer.y, computer.z)
  const initialYaw = useRef(turtleHeadingYaw[computer.direction || 'north'] || 0)
  const turnVelocity = useRef(0)
  const shadowPosition = useRef(new Vector3(NaN, NaN, NaN))
  const shadowYaw = useRef(NaN)
  useLayoutEffect(() => {
    if (body.current) renderedPositions?.set(computer.id, body.current.position)
    return () => {
      renderedPositions?.delete(computer.id)
    }
  }, [computer.id, renderedPositions])
  useFrame((_, delta) => {
    if (!body.current || !heading.current) return
    if (!online || body.current.position.distanceToSquared(target.current) > 64 * 64) {
      body.current.position.copy(target.current)
      velocity.current.set(0, 0, 0)
      heading.current.rotation.y = turtleHeadingYaw[computer.direction || 'north'] || 0
      turnVelocity.current = 0
    } else {
      for (const axis of ['x', 'y', 'z'] as const) {
        const [value, speed] = smoothTurtleAxis(
          body.current.position[axis],
          velocity.current[axis],
          target.current[axis],
          delta,
          tickSpeed
        )
        body.current.position[axis] = value
        velocity.current[axis] = speed
      }
      const current = heading.current.rotation.y
      const desired = turtleHeadingYaw[computer.direction || 'north'] || 0
      const nearest = current + Math.atan2(Math.sin(desired - current), Math.cos(desired - current))
      const [yaw, speed] = smoothTurtleAxis(current, turnVelocity.current, nearest, delta, tickSpeed)
      heading.current.rotation.y = yaw
      turnVelocity.current = speed
    }
    if (shadows && (
      !shadowPosition.current.equals(body.current.position) ||
      shadowYaw.current !== heading.current.rotation.y
    )) {
      shadowPosition.current.copy(body.current.position)
      shadowYaw.current = heading.current.rotation.y
      onShadowChange?.()
    }
  }, -2)
  return (
    <group
      userData={{ viewportKind: 'turtle', turtleId: computer.id, interactive }}
      ref={body}
      position={initialPosition.current}
      onClick={(event) => {
        if (!interactive) return
        event.stopPropagation()
        onSelect({ ctrlKey: event.ctrlKey, metaKey: event.metaKey })
      }}
    >
      <group ref={heading} rotation={[0, initialYaw.current, 0]}>
        <TurtleModel shadows={shadows} onShadowChange={onShadowChange} />
      </group>
      {showLabel && (
        <Html position={[0, TURTLE_LABEL_HEIGHT, 0]} center style={{ pointerEvents: 'none' }}>
          <button
            type="button"
            className={`turtle-label ${selected ? 'selected' : ''}`}
            data-turtle-id={computer.id}
            aria-pressed={selected}
            disabled={!interactive}
            style={interactive ? undefined : { pointerEvents: 'none' }}
            title="Click to select — Ctrl/Cmd-click to toggle selection — Double-click to focus"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              if (!interactive) return
              event.stopPropagation()
              onSelect({ ctrlKey: event.ctrlKey, metaKey: event.metaKey })
            }}
            onDoubleClick={(event) => {
              if (!interactive) return
              event.stopPropagation()
              onFocus()
            }}
          >
            {computer.label || `Turtle ${computer.id}`}
            {online ? '' : ' (offline)'}
          </button>
        </Html>
      )}
    </group>
  )
}
