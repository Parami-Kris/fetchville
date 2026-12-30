import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './', // works at a site's root and under /<repository>/ on GitHub Pages
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8001' } },
})
