import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { Ref } from 'react'
import { useThree } from '@react-three/fiber'
import { Edges, Html, Line } from '@react-three/drei'
import { Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { Mesh } from 'three'
import type { ComputerData } from '../lib/worldState'
import type { BlockSource } from '../lib/blockStore'
import { api, APIError } from '../lib/api'
import { createBlockPicker } from '../lib/blockPicking'
import { blockIndex, indexedBlock } from '../lib/blockStore'
import { useManualControl } from '../hooks/useManualControl'
import {
  lockRoutePoint,
  routeActions,
  routeKey,
  routeLines,
  routeGuides,
  toggleRouteConstraint
} from '../lib/routes'
import type { RouteConstraint, RoutePoint } from '../lib/routes'

/** Page-bound route runner: no queued actions, retries, digging or exploration resume. */
export type RouteToolHandle = { stop: () => Promise<void> }
export function RouteTool({
  computer,
  available,
  scope,
  contextKey,
  blocks,
  computers,
  onClose,
  editing = true,
  onConfirmed,
  ref
}: {
  computer?: ComputerData
  available: boolean
  scope: string
  contextKey: string
  blocks: BlockSource
  computers: ComputerData[]
  onClose: () => void
  editing?: boolean
  onConfirmed?: () => void
  ref?: Ref<RouteToolHandle>
}): React.JSX.Element {
  const [waypoints, setWaypoints] = useState<RoutePoint[]>([])
  const queue = useRef<RoutePoint[]>([])
  const replaceWaypoints = (points: RoutePoint[]): void => {
    queue.current = points
    setWaypoints(points)
  }
  const [extension, setExtension] = useState<RoutePoint[] | null>(null)
  const extensionOrigin = useRef<RoutePoint | null>(null)
  const endpoint = useRef<Mesh>(null)
  const [constraint, setConstraint] = useState<RouteConstraint>(null)
  const axis = constraint?.axis ?? null
  const plane = constraint?.plane ?? false
  const pointer = useRef<{ clientX: number; clientY: number } | null>(null)
  const [hover, setHover] = useState<RoutePoint | null>(null)
  const [path, setPath] = useState<RoutePoint[]>([])
  const [message, setMessage] = useState(
    'Click a terrain face to place a waypoint next to it, or use X/Y/Z to place along an axis.'
  )
  const [running, setRunning] = useState(false)
  const markers = [...waypoints, ...(extension || [])]
  const cancelled = useRef(false),
    executing = useRef(false)
  const previewGeneration = useRef(0)
  const latest = useRef({ blocks, computers, computer, available })
  latest.current = { blocks, computers, computer, available }
  const control = useManualControl({
    computer,
    available,
    scope,
    contextKey,
    enabled: true,
    keyboard: false
  })
  const confirmed = control.phase !== 'off'
  const placing = !confirmed || extension !== null
  const get = useThree((s) => s.get),
    canvas = useThree((s) => s.gl.domElement)
  const pick = useMemo(() => createBlockPicker(), [])
  const stop = (): void => {
    cancelled.current = true
    control.exit()
    setRunning(false)
  }
  useImperativeHandle(
    ref,
    () => ({
      stop: async () => {
        cancelled.current = true
        await control.finish()
        setRunning(false)
      }
    }),
    [control.finish]
  )
  const anchor =
    extension !== null
      ? extension.at(-1) || extensionOrigin.current || waypoints.at(-1) || computer
      : waypoints.at(-1) || computer
  useEffect(
    () => () => {
      cancelled.current = true
    },
    []
  )
  useEffect(() => {
    if (running && (!available || control.phase === 'off')) {
      cancelled.current = true
      setRunning(false)
      setMessage(control.message || 'Route stopped; control unavailable.')
    }
  }, [available, control.phase, control.message, running])
  useEffect(() => {
    if (control.phase === 'off' && control.message) setMessage(control.message)
  }, [control.phase, control.message])
  useEffect(() => {
    if (executing.current) return
    if (!computer || !waypoints.length) {
      setPath([])
      return
    }
    let active = true
    const revision = ++previewGeneration.current
    setPath([])
    const timer = window.setTimeout(() => {
      void api<{ path: RoutePoint[] }>(
        `/computers/${computer.id}/route-preview?${scope}`,
        'POST',
        {
          waypoints
        }
      )
        .then((result) => {
          if (active && revision === previewGeneration.current) {
            setPath(result.path)
            setMessage(
              `${waypoints.length} waypoints · ${result.path.length - 1} steps · Enter to start`
            )
          }
        })
        .catch((error) => {
          if (active && revision === previewGeneration.current)
            setMessage(String(error.message || error))
        })
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [waypoints, computer?.id, scope])

  useEffect(() => {
    if (!editing || !anchor || control.phase === 'stopping') return
    const ray = new Raycaster(),
      normalized = new Vector2(),
      target = new Vector3(),
      faceNormal = new Vector3()
    const locate = (event: { clientX: number; clientY: number }): RoutePoint | null => {
      const bounds = canvas.getBoundingClientRect()
      normalized.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        (-(event.clientY - bounds.top) / bounds.height) * 2 + 1
      )
      const { camera, scene } = get()
      ray.setFromCamera(normalized, camera)
      if (axis && plane) {
        const normal = new Vector3()
        normal[axis] = 1
        if (!ray.ray.intersectPlane(new Plane(normal, -anchor[axis]), target)) return null
      } else if (axis) {
        const a = new Vector3(anchor.x, anchor.y, anchor.z),
          delta = new Vector3()
        delta[axis] = 256
        ray.ray.distanceSqToSegment(a.clone().sub(delta), a.clone().add(delta), undefined, target)
      } else {
        const block = pick(scene, camera, normalized, faceNormal)
        if (block) target.set(block.x, block.y, block.z).add(faceNormal)
        else if (!ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -anchor.y), target))
          return null
      }
      const p = lockRoutePoint(
        { x: Math.round(target.x), y: Math.round(target.y), z: Math.round(target.z) },
        anchor,
        axis,
        plane
      )
      if (p.y < -64 || p.y > 319 || Math.abs(p.x) > 30000000 || Math.abs(p.z) > 30000000)
        return null
      return indexedBlock(blockIndex(latest.current.blocks), p) ? null : p
    }
    const move = (event: PointerEvent): void => {
      pointer.current = { clientX: event.clientX, clientY: event.clientY }
      if (!event.buttons) setHover(locate(event))
    }
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const p = locate(event)
      pointer.current = { clientX: event.clientX, clientY: event.clientY }
      if (endpoint.current && ray.intersectObject(endpoint.current, false).length) {
        extensionOrigin.current = markers.at(-1) || anchor
        setExtension((current) => current || [])
        setMessage('Extending final checkpoint · click to add checkpoints · Enter confirms')
        return
      }
      if (
        !placing ||
        !p ||
        markers.length >= 64 ||
        routeKey(markers.at(-1) || anchor) === routeKey(p)
      )
        return
      if (extension !== null) setExtension((points) => [...(points || []), p])
      else replaceWaypoints([...queue.current, p])
    }
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerdown', down, true)
    if (pointer.current) setHover(locate(pointer.current))
    else if (axis) setHover({ x: anchor.x, y: anchor.y, z: anchor.z })
    return () => {
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerdown', down, true)
    }
  }, [
    editing,
    anchor,
    axis,
    plane,
    canvas,
    get,
    pick,
    placing,
    control.phase,
    extension,
    waypoints
  ])

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (!editing) return
      if (
        event.isComposing ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.querySelector('[role="dialog"], [role="menu"]') ||
        (event.target instanceof Element &&
          event.target.closest('button,input,textarea,select,[contenteditable="true"]'))
      )
        return
      const k = event.key.toLowerCase()
      if (!['x', 'y', 'z', 'escape', 'backspace', 'enter'].includes(k)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (k === 'escape') {
        setExtension(null)
        onClose()
        return
      }
      if ((running && extension === null) || control.phase === 'stopping') return
      if (k === 'backspace') {
        if (extension !== null) setExtension((points) => points?.slice(0, -1) || [])
        else replaceWaypoints(queue.current.slice(0, -1))
      } else if (k === 'enter') {
        const additions = extension || []
        if (extension !== null && !additions.length) {
          setMessage('Place a new checkpoint to extend the route.')
          return
        }
        const points = [...queue.current, ...additions]
        if (!points.length) setMessage('Place at least one waypoint before confirming.')
        else if (!available)
          setMessage('Route control needs an online turtle, permission, and an updated controller.')
        else {
          if (additions.length) replaceWaypoints(points)
          setExtension(null)
          previewGeneration.current++
          cancelled.current = false
          if (executing.current) {
            onConfirmed?.()
            setMessage('Route extension confirmed')
          } else control.enter()
        }
      } else if (k === 'x' || k === 'y' || k === 'z')
        setConstraint((current) => toggleRouteConstraint(current, k, event.shiftKey))
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  useEffect(() => {
    if (control.phase !== 'active' || executing.current) return
    executing.current = true
    setRunning(true)
    void (async () => {
      try {
        const blocked: RoutePoint[] = []
        let travelled = 0
        const act = async (action: Parameters<typeof control.step>[0]) => {
          if (cancelled.current || !latest.current.available) throw new Error('Route stopped.')
          const result = await control.step(action)
          await new Promise((resolve) => setTimeout(resolve, 120))
          return result
        }
        const inspect = async () => {
          const deadline = Date.now() + 10000
          for (;;) {
            try {
              return await act('inspect')
            } catch (error) {
              if (!(error instanceof APIError) || error.status !== 429 || !error.retryAfter)
                throw error
              const delay = Number(error.retryAfter) * 1000
              if (!Number.isFinite(delay) || delay < 1000 || Date.now() + delay > deadline)
                throw new Error('Terrain uploads are still throttled; try the route again shortly.')
              setMessage('Terrain uploads are busy; waiting to inspect the next cell…')
              await new Promise((resolve) => setTimeout(resolve, delay))
            }
          }
        }
        let waypoint = 0
        while (queue.current.length) {
          const goal = queue.current[0]
          let reached = false
          while (!reached) {
            if (cancelled.current) throw new Error('Route stopped.')
            const result = await api<{
              path: RoutePoint[]
              direction: string
            }>(`/computers/${computer!.id}/route-preview?${scope}`, 'POST', {
              waypoints: [goal],
              blocked
            })
            let direction = result.direction
            if (waypoint === 0 && travelled === 0 && blocked.length === 0) {
              if (cancelled.current) throw new Error('Route stopped.')
              onConfirmed?.()
            }
            setPath(result.path)
            let replan = false
            for (let i = 1; i < result.path.length; i++) {
              const from = result.path[i - 1],
                to = result.path[i]
              const step = routeActions(from, to, direction)
              for (const action of step.actions.slice(0, -1)) {
                if ((await act(action)).status !== 'ok')
                  throw new Error('Cannot turn; route stopped.')
              }
              direction = step.direction
              const survey = await inspect()
              if (!survey.position || !survey.observations)
                throw new Error('Update the turtle controller for route scanning.')
              const observation = survey.observations.find((b) => routeKey(b) === routeKey(to))
              if (!observation) throw new Error('Next cell was not inspected; route stopped.')
              const occupied = latest.current.computers.some(
                (c) => c.id !== computer!.id && routeKey(c) === routeKey(to)
              )
              if (
                occupied ||
                !['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'].includes(
                  observation.name
                )
              ) {
                blocked.push(to)
                replan = true
              } else {
                const movement = await act(step.actions.at(-1)!)
                if (movement.status === 'blocked') {
                  blocked.push(to)
                  replan = true
                } else {
                  if (++travelled > 2048) throw new Error('Route travel limit reached; stopped.')
                  setPath(result.path.slice(i))
                }
              }
              if (blocked.length > 128) throw new Error('Too many obstructions; route stopped.')
              setMessage(
                replan
                  ? 'Obstacle discovered; scanning and replanning…'
                  : `Following checkpoint · ${queue.current.length} remaining · ${travelled} steps`
              )
              if (replan) break
            }
            reached = !replan
          }
          if (cancelled.current) throw new Error('Route stopped.')
          replaceWaypoints(queue.current.slice(1))
          waypoint++
        }
        setMessage('Route complete; turtle idle.')
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Route stopped.')
      } finally {
        control.exit()
        executing.current = false
        setRunning(false)
      }
    })()
  }, [control.phase])

  const placementStart = extension !== null ? extensionOrigin.current : anchor
  const placement =
    editing && placing && control.phase !== 'stopping' && placementStart
      ? [placementStart, ...(extension || []), ...(hover ? [hover] : [])]
      : []

  return (
    <>
      {editing &&
        placing &&
        control.phase !== 'stopping' &&
        (hover || anchor) &&
        routeGuides((hover || anchor)!, constraint).map((guide) => (
          <Line
            key={guide.axis}
            userData={{ routeGuideAxis: guide.axis }}
            points={guide.points}
            color={guide.color}
            lineWidth={1.5}
            depthTest={false}
            depthWrite={false}
            renderOrder={10}
            raycast={() => {}}
          />
        ))}
      {routeLines(
        path.length > 1 ? path : computer ? [computer, ...waypoints] : [],
        confirmed,
        placement
      ).map(({ points, dashed }, i) => (
        <Line
          key={i}
          points={points}
          color="#e9b949"
          lineWidth={2}
          dashed={dashed}
          dashSize={0.4}
          gapSize={0.3}
        />
      ))}
      {markers.map((p, i) => (
        <mesh
          key={i}
          ref={i === markers.length - 1 ? endpoint : undefined}
          position={[p.x, p.y, p.z]}
          userData={{ routeEndpoint: i === markers.length - 1 }}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#e9b949" transparent opacity={0.22} depthWrite={false} />
          <Edges
            color={extension !== null && i === markers.length - 1 ? '#fff' : '#e9b949'}
            raycast={() => {}}
          />
          <Html center style={{ pointerEvents: 'none' }}>
            <span
              data-route-waypoint={i + 1}
              style={{ color: '#fff', fontWeight: 700, fontSize: 14, textShadow: '0 1px 3px #000' }}
            >
              {i + 1}
            </span>
          </Html>
        </mesh>
      ))}
      {editing && hover && placing && control.phase !== 'stopping' && (
        <mesh
          position={[hover.x, hover.y, hover.z]}
          userData={{ routePlacement: true }}
          raycast={() => {}}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#e9b949" transparent opacity={0.35} />
        </mesh>
      )}
      {editing && (
        <Html fullscreen style={{ pointerEvents: 'none' }}>
          <section
            className="manual-control-status"
            style={{ pointerEvents: 'auto' }}
            aria-label="Turtle route"
          >
            <strong>Route · {computer ? `#${computer.id}` : 'Select one turtle'}</strong>
            <p role="status">{control.phase === 'stopping' ? control.message : message}</p>
            <small>
              X/Y/Z:{' '}
              {axis
                ? plane
                  ? `${['x', 'y', 'z']
                      .filter((a) => a !== axis)
                      .join('')
                      .toUpperCase()} plane locked (${axis.toUpperCase()} fixed; Shift+${axis.toUpperCase()} unlocks)`
                  : `${axis.toUpperCase()} axis locked (press again to unlock)`
                : 'free placement'}{' '}
              · Shift+X/Y/Z excludes that axis · Backspace undo · Enter confirm · Escape leaves
              editor (confirmed routes continue)
              {' · Click the final checkpoint to extend the route'}
            </small>
            {hover && (
              <p>
                {hover.x}, {hover.y}, {hover.z}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                stop()
                onClose()
              }}
            >
              {running || control.phase !== 'off' ? 'Stop route' : 'Cancel route'}
            </button>
          </section>
        </Html>
      )}
    </>
  )
}
