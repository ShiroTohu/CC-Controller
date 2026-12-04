import { Component, Suspense, useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { Html, useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Box3, Vector3 } from 'three'
import type { Group } from 'three'
import type { ComputerData } from '../lib/worldState'
import type { SelectionModifiers } from '../lib/deviceSelection'
import {
  createTurtleTurn,
  sampleTurtleTurn,
  TURTLE_MODEL_YAW,
  turtleHeadingYaw
} from '../lib/turtleOrientation'
import type { TurtleTurn } from '../lib/turtleOrientation'
import modelUrl from '../assets/models/turtle.glb?url'

function FallbackBody(): React.JSX.Element {
  return (
    <mesh>
      <boxGeometry args={[0.9, 0.9, 0.9]} />
      <meshStandardMaterial color="#d4a855" />
    </mesh>
  )
}

class ModelBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <FallbackBody /> : this.props.children
  }
}

function TurtleBody(): React.JSX.Element {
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

  return (
    <group scale={model.scale} rotation={[0, TURTLE_MODEL_YAW, 0]}>
      <primitive object={model.clone} position={model.center.clone().negate()} dispose={null} />
    </group>
  )
}

/** Shared normalized asset; each view gets its own clone without disposing cached resources. */
export function TurtleModel(): React.JSX.Element {
  return (
    <ModelBoundary>
      <Suspense fallback={<FallbackBody />}>
        <TurtleBody />
      </Suspense>
    </ModelBoundary>
  )
}

export function Turtle({
  computer,
  live,
  selected,
  interactive = true,
  onSelect,
  onFocus
}: {
  computer: ComputerData
  live: boolean
  selected: boolean
  interactive?: boolean
  onSelect: (modifiers?: SelectionModifiers) => void
  onFocus: () => void
}): React.JSX.Element {
  const online = live && computer.online
  const heading = useRef<Group>(null)
  const initialYaw = useRef(turtleHeadingYaw[computer.direction || 'north'] || 0)
  const lastDirection = useRef(computer.direction)
  const animation = useRef<{ turn: TurtleTurn; elapsed: number } | null>(null)
  useLayoutEffect(() => {
    if (!heading.current || lastDirection.current === computer.direction) return
    lastDirection.current = computer.direction
    if (!online) {
      animation.current = null
      heading.current.rotation.y = turtleHeadingYaw[computer.direction || 'north'] || 0
      return
    }
    animation.current = {
      turn: createTurtleTurn(
        heading.current.rotation.y,
        computer.direction,
        computer.turn_duration_ms
      ),
      elapsed: 0
    }
  }, [computer.direction, computer.turn_duration_ms, online])
  useFrame((_, delta) => {
    const active = animation.current
    if (!active || !heading.current) return
    active.elapsed += delta
    heading.current.rotation.y = sampleTurtleTurn(active.turn, active.elapsed)
    if (active.elapsed >= active.turn.duration) animation.current = null
  })
  return (
    <group
      userData={{ viewportKind: 'turtle', interactive }}
      position={[computer.x, computer.y, computer.z]}
      onClick={
        interactive
          ? (event) => {
              event.stopPropagation()
              onSelect({ ctrlKey: event.ctrlKey, metaKey: event.metaKey })
            }
          : undefined
      }
    >
      <group ref={heading} rotation={[0, initialYaw.current, 0]}>
        <TurtleModel />
      </group>
      <Html position={[0, 0.8, 0]} center style={{ pointerEvents: 'none' }}>
        <button
          type="button"
          className={`turtle-label ${selected ? 'selected' : ''}`}
          aria-pressed={selected}
          disabled={!interactive}
          style={interactive ? undefined : { pointerEvents: 'none' }}
          title="Click to select — Ctrl/Cmd-click to toggle selection — Double-click to focus"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onSelect({ ctrlKey: event.ctrlKey, metaKey: event.metaKey })
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            onFocus()
          }}
        >
          {computer.label || `Turtle ${computer.id}`}
          {online ? '' : ' (offline)'}
        </button>
      </Html>
    </group>
  )
}
