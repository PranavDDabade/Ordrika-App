import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { previewHeaders } from './securityHeaders.js';

// Libraries change far less often than the app, so each group gets its own file. After a
// deploy, returning visitors' browsers keep these cached and download only the app code.
const VENDOR_GROUPS = [
  ['vendor-react', ['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler']],
  ['vendor-motion', ['framer-motion', 'motion-dom', 'motion-utils']],
  ['vendor-socket', ['socket.io-client', 'engine.io-client', 'socket.io-parser', 'engine.io-parser', '@socket.io/component-emitter', 'debug', 'ms']],
  ['vendor-icons', ['lucide-react']],
];

function vendorChunk(id) {
  const path = id.split('node_modules/').pop();
  if (path === id) return undefined;
  const parts = path.split('/');
  const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
  return VENDOR_GROUPS.find(([, names]) => names.includes(name))?.[0];
}

export default defineConfig({
  plugins: [react()],
  preview: { headers: previewHeaders() },
  build: {
    rollupOptions: {
      output: { manualChunks: vendorChunk },
    },
  },
});
