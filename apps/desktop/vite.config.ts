import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// BASE_PATH：部署到 GitHub Pages 時設為 /local-ai-painter/，桌面版維持 ./
export default defineConfig({
  plugins: [react()],
  base: process.env.BASE_PATH ?? './',
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: true },
  build: { target: 'es2021', outDir: 'dist' },
});
