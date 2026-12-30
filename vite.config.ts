import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { lightThemePlugin } from './build/light-theme-plugin'
export default defineConfig({
  plugins: [lightThemePlugin(), react(), tailwindcss()],
})
