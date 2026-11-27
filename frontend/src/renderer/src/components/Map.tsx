import { useEffect, useState, useMemo } from "react"
import { Canvas } from "@react-three/fiber"
import { OrbitControls } from "@react-three/drei"

import { InstancedBlocks } from "./Block"
import { BlockData } from "./BlockData"
import { WorldGrid, SEA_LEVEL, VIEW_DISTANCE, SCENE_BACKGROUND } from "./WorldGrid"

function Map(): React.JSX.Element {
    const [blocks, setBlocks] = useState<BlockData[]>([])

    useEffect(() => {
        const fetchBlocks = async () => {
            try {
                // Browser dev servers proxy API requests; packaged Electron uses localhost.
                const apiUrl = window.location.protocol === 'file:'
                    ? 'http://localhost:8000/api/v1/blocks/'
                    : '/api/v1/blocks/'
                const response = await fetch(apiUrl)
                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`)
                }
                const data = await response.json()
                setBlocks(data)
            } catch (error) {
                console.error("Error fetching blocks:", error)
            }
        }
        fetchBlocks()
    }, [])

    // Calculate the center of all blocks
    const center = useMemo(() => {
        if (blocks.length === 0) return { x: 0, y: SEA_LEVEL, z: 0 }
        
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
        // Keep the initial view inside the fog range, even for very large datasets.
        return Math.min(maxDistance * 2.5, VIEW_DISTANCE / 4)
    }, [blocks, center])

    return (
        <div style={{ width: '100%', height: '100%', background: SCENE_BACKGROUND, position: 'relative' }}>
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
                <div>Camera position: ({center.x + cameraDistance}, {center.y + cameraDistance}, {center.z + cameraDistance})</div>
            </div>

            <Canvas camera={{ 
                position: [center.x + cameraDistance, center.y + cameraDistance, center.z + cameraDistance],
                fov: 75,
                near: 0.1,
                far: VIEW_DISTANCE * 2
            }}>
                <color attach="background" args={[SCENE_BACKGROUND]} />
                <fog attach="fog" args={[SCENE_BACKGROUND, VIEW_DISTANCE / 3, VIEW_DISTANCE]} />
                <ambientLight intensity={0.5} />
                <directionalLight position={[center.x + 10, center.y + 10, center.z + 5]} intensity={1} />
                
                <WorldGrid />
                
                {/* Use instanced rendering for better performance */}
                <InstancedBlocks blocks={blocks} />
                
                <OrbitControls 
                    target={[center.x, center.y, center.z]}
                    enablePan={true} 
                    enableZoom={true} 
                    enableRotate={true} 
                    maxDistance={VIEW_DISTANCE * 0.75}
                />
            </Canvas>
        </div>
    )
}

export default Map
