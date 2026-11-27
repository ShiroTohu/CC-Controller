import { Component, Suspense, useMemo } from 'react'
import type { ReactNode } from 'react'
import { Html, useGLTF } from '@react-three/drei'
import { Box3, Vector3 } from 'three'
import type { ComputerData } from '../lib/worldState'
import { TURTLE_MODEL_YAW, turtleHeadingYaw } from '../lib/turtleOrientation'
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
      <primitive object={model.clone} position={model.center.clone().negate()} />
    </group>
  )
}

export function Turtle({
  computer,
  live,
  selected,
  onSelect
}: {
  computer: ComputerData
  live: boolean
  selected: boolean
  onSelect: () => void
}): React.JSX.Element {
  const online = live && computer.online
  return (
    <group
      position={[computer.x, computer.y, computer.z]}
      onClick={(event) => {
        event.stopPropagation()
        onSelect()
      }}
    >
      <group rotation={[0, turtleHeadingYaw[computer.direction || 'north'] || 0, 0]}>
        <ModelBoundary>
          <Suspense fallback={<FallbackBody />}>
            <TurtleBody />
          </Suspense>
        </ModelBoundary>
        {/* Explicit -Z forward indicator; does not depend on GLB authoring axes. */}
        <mesh position={[0, 0, -0.65]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.12, 0.25, 4]} />
          <meshBasicMaterial color={online ? '#65e5b2' : '#888888'} />
        </mesh>
      </group>
      <Html position={[0, 0.8, 0]} center style={{ pointerEvents: 'none' }}>
        <span className={`turtle-label ${selected ? 'selected' : ''}`}>
          {computer.label || `Turtle ${computer.id}`}
          {online ? '' : ' (offline)'}
        </span>
      </Html>
    </group>
  )
}
