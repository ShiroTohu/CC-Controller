import { Quaternion, Vector3 } from 'three'

export const compassDirections = [
  { label: 'N', axis: '−Z', vector: [0, 0, -1], color: '#ff8585' },
  { label: 'E', axis: '+X', vector: [1, 0, 0], color: '#edc46c' },
  { label: 'S', axis: '+Z', vector: [0, 0, 1], color: '#c6cbd4' },
  { label: 'W', axis: '−X', vector: [-1, 0, 0], color: '#c6cbd4' },
  { label: 'Up', axis: '+Y', vector: [0, 1, 0], color: '#65e5b2' }
] as const

/** Rotate world-space directions into the camera's local frame, without translation. */
export function projectCompass(cameraQuaternion: Quaternion) {
  const inverse = cameraQuaternion.clone().invert()
  return compassDirections.map((direction) => {
    const point = new Vector3(...direction.vector).applyQuaternion(inverse)
    return { ...direction, x: point.x * 48, y: -point.y * 48, depth: point.z }
  })
}
