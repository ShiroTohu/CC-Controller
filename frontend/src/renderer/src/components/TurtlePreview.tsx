import { Component, memo, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import type { Group } from 'three'
import { TurtleModel } from './Turtle'
import {
  advanceTurtlePreview,
  TURTLE_PREVIEW_CAMERA,
  TURTLE_PREVIEW_FPS
} from '../lib/turtlePreview'

class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <span>Preview unavailable</span> : this.props.children
  }
}

function PreviewScene({ spinning }: { spinning: boolean }): React.JSX.Element {
  const model = useRef<Group>(null)
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    if (!spinning) return
    // Demand rendering: no idle 60/144 Hz loop or React state updates per frame.
    const timer = setInterval(() => invalidate(), 1000 / TURTLE_PREVIEW_FPS)
    return () => clearInterval(timer)
  }, [spinning, invalidate])
  useFrame((_, delta) => {
    if (spinning && model.current) {
      model.current.rotation.y = advanceTurtlePreview(model.current.rotation.y, delta)
    }
  })
  return (
    <>
      <ambientLight intensity={1} />
      <directionalLight position={[3, 4, 2]} intensity={2} />
      <directionalLight position={[-3, 1, -2]} intensity={0.5} />
      <group ref={model} rotation={[0, Math.PI, 0]}>
        <TurtleModel />
      </group>
    </>
  )
}

export const TurtlePreview = memo(function TurtlePreview(): React.JSX.Element {
  const element = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState !== 'hidden')
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const motion = () => setReducedMotion(query.matches)
    const visibility = () => setPageVisible(document.visibilityState !== 'hidden')
    query.addEventListener('change', motion)
    document.addEventListener('visibilitychange', visibility)
    const observer = new IntersectionObserver((entries) =>
      setVisible(entries[entries.length - 1]?.isIntersecting || false)
    )
    observer.observe(element.current!)
    return () => {
      query.removeEventListener('change', motion)
      document.removeEventListener('visibilitychange', visibility)
      observer.disconnect()
    }
  }, [])
  return (
    <div
      ref={element}
      className="turtle-preview"
      role="img"
      aria-label="3D turtle preview"
      title="Decorative model preview; actual facing is shown in the diagnostics."
      data-spinning={visible && pageVisible && !reducedMotion}
    >
      <PreviewBoundary>
        {/* The decorative preview may unmount before the canvas can attach pointer listeners. */}
        <Canvas
          frameloop="demand"
          dpr={1}
          camera={TURTLE_PREVIEW_CAMERA}
          gl={{ antialias: false, alpha: true, powerPreference: 'low-power' }}
          events={() => ({ enabled: false, priority: 1 })}
          fallback={<span>Preview unavailable</span>}
          onCreated={({ camera }) => camera.lookAt(0, 0, 0)}
        >
          <PreviewScene spinning={visible && pageVisible && !reducedMotion} />
        </Canvas>
      </PreviewBoundary>
    </div>
  )
})
