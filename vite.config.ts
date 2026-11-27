import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages 會把站台放在 /<repo>/ 底下
export default defineConfig({
  base: './',
  plugins: [react()],
})
