import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Public website (and, from Phase 3, the player portal). Built as a static
// site; it talks to the existing backend through VITE_API_URL.
export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  build: {
    sourcemap: false,
  },
});
