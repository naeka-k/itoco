import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/itoco',
  server: {
    port: 5173,
    proxy: {
      '/itoco/api': 'http://localhost:3001'
    }
  }
})
