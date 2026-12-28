import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Domain root by default. Set BASE_PATH for a subpath build.
  base: process.env.BASE_PATH ?? '/',
  build: {
    chunkSizeWarningLimit: 1500,
  },
  plugins: [react()],
  server: {
    fs: {
      allow: ['..'],
    },
  },
});
