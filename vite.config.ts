import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@components': path.resolve(__dirname, './src/components'),
      '@components/*': path.resolve(__dirname, './src/components/*'),
      '@features': path.resolve(__dirname, './src/features'),
      '@features/*': path.resolve(__dirname, './src/features/*'),
      '@lib': path.resolve(__dirname, './src/lib'),
      '@lib/*': path.resolve(__dirname, './src/lib/*'),
      '@styles': path.resolve(__dirname, './src/styles'),
      '@styles/*': path.resolve(__dirname, './src/styles/*'),
    },
  },
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'paper': ['paper'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // O Rust compila em src-tauri/target; vigiar lá trava o Vite (EBUSY no .exe em uso).
    watch: { ignored: ['**/src-tauri/**', '**/release/**', '**/sidecar/**'] },
  },
})