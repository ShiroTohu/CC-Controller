import { useEffect, useState, useMemo } from "react"
import { Canvas } from "@react-three/fiber"
import { OrbitControls } from "@react-three/drei"

import Block from "./Block"
import { BlockData } from "./BlockData"

function Map(): React.JSX.Element {
    const [blocks, setBlocks] = useState<BlockData[]>([])

    console.log("Map component mounted")

    useEffect(() => {
        console.log("useEffect running - fetching blocks...")
        const fetchBlocks = async () => {
            try {
                // Use full URL for Electron, relative for web
                const apiUrl = 'http://localhost:8000/api/v1/blocks/'
                console.log("Fetching from:", apiUrl)
                const response = await fetch(apiUrl)
                console.log("Response received:", response.status, response.statusText)
                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`)
                }
                const data = await response.json()
                console.log("Data parsed:", data)
                setBlocks(data)
            } catch (error) {
                console.error("Error fetching blocks:", error)
            }
        }
        fetchBlocks()
    }, [])

    // Calculate the center of all blocks
    const center = useMemo(() => {
        if (blocks.length === 0) return { x: 0, y: 0, z: 0 }
        
        const sum = blocks.reduce(
            (acc, block) => ({
                x: acc.x + block.x,
                y: acc.y + block.y,
                z: acc.z + block.z
            }),
            { x: 0, y: 0, z: 0 }
        )
        
        return {
            x: sum.x / blocks.length,
            y: sum.y / blocks.length,
            z: sum.z / blocks.length
        }
    }, [blocks])

    // Calculate camera distance based on spread of blocks
    const cameraDistance = useMemo(() => {
        if (blocks.length === 0) return 50
        
        const distances = blocks.map(block => 
            Math.sqrt(
                Math.pow(block.x - center.x, 2) +
                Math.pow(block.y - center.y, 2) +
                Math.pow(block.z - center.z, 2)
            )
        )
        
        const maxDistance = Math.max(...distances, 10)
        return maxDistance * 2.5 // Give some extra space
    }, [blocks, center])

    console.log("Rendering with blocks:", blocks.length, "Center:", center, "Distance:", cameraDistance)

    return (
        <div style={{ width: '100%', height: '100%', background: '#1a1a1a', position: 'relative' }}>
            {/* Debug overlay */}
            <div style={{ 
                position: 'absolute', 
                top: 10, 
                left: 10, 
                color: 'white', 
                background: 'rgba(0,0,0,0.7)',
                padding: '10px',
                borderRadius: '5px',
                zIndex: 1000,
                fontFamily: 'monospace'
            }}>
                <div>Blocks loaded: {blocks.length}</div>
                <div>Center: ({center.x.toFixed(1)}, {center.y.toFixed(1)}, {center.z.toFixed(1)})</div>
                <div>Camera distance: {cameraDistance.toFixed(1)}</div>
            </div>

            <Canvas camera={{ 
                position: [center.x + cameraDistance, center.y + cameraDistance, center.z + cameraDistance],
                fov: 75
            }}>
                <ambientLight intensity={0.5} />
                <directionalLight position={[center.x + 10, center.y + 10, center.z + 5]} intensity={1} />
                
                {/* Grid helper at center to show orientation */}
                <gridHelper args={[100, 10, 0x888888, 0x444444]} position={[center.x, center.y - 5, center.z]} />
                
                {blocks.map((block, index) => (
                    <Block 
                        key={index}
                        name={block.name}
                        x={block.x} 
                        y={block.y} 
                        z={block.z}
                        direction={block.direction}
                    />
                ))}
                <OrbitControls 
                    target={[center.x, center.y, center.z]}
                    enablePan={true} 
                    enableZoom={true} 
                    enableRotate={true} 
                />
            </Canvas>
        </div>
    )
}

export default Map