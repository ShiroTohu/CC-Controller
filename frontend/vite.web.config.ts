import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  plugins: [react()],
  // These dependencies are normally discovered after the experimental renderer
  // is enabled. Prebundle them so a running tab doesn't get an obsolete URL.
  optimizeDeps: { include: ['three/webgpu', 'three/tsl'] },
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/client/ws': {
        target: process.env.API_PROXY_TARGET || 'http://localhost:8000',
        ws: true
      },
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://localhost:8000',
        changeOrigin: true
      }
    }
  }
})
