import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // Domain root by default. Set BASE_PATH for a subpath build.
  base: process.env.BASE_PATH ?? '/',
  build: {
    chunkSizeWarningLimit: 1500,
  },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  server: {
    fs: {
      allow: ['..'],
    },
  },
});
