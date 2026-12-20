import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    rollupOptions: {
      input: ['index.html', 'src/view/three/demo.html', 'src/view/three/warehouse.html'],
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/cannon-es')) return 'cannon'
          if (id.includes('node_modules/three/build/three.core')) return 'three-core'
          if (id.includes('node_modules/three/build/three.module')) return 'three-webgl'
        }
      }
    }
  }
})
