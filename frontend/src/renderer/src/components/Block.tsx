import { BlockData } from "./BlockData"

// Generate a consistent color based on a string (name)
function stringToColor(str: string): string {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash)
  }
  
  // Convert hash to HSL color (hue: 0-360, saturation: 70%, lightness: 60%)
  const hue = Math.abs(hash) % 360
  return `hsl(${hue}, 70%, 60%)`
}

function Block({ name, x, y, z, direction: _direction }: BlockData): React.JSX.Element {
  const color = stringToColor(name)

  return (
    <mesh position={[x, y, z]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={color} />
    </mesh>
  )
}

export default Block