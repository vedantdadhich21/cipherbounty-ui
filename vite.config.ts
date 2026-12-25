import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// COOP/COEP headers make the page cross-origin isolated, which unlocks SharedArrayBuffer and lets the
// Zama SDK run multi-threaded FHE encryption in Web Workers on testnet. If a host cannot serve these
// headers the SDK automatically falls back to single-threaded (slower) encryption.
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// https://vite.dev/config/
export default defineConfig({
  // GitHub Pages project sites are served from /<repo>/; CI sets VITE_BASE accordingly.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  server: {
    headers: crossOriginIsolationHeaders,
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
  build: {
    target: 'es2022',
    // The Zama SDK bundles FHE WASM loaders + viem; its chunk is legitimately large.
    chunkSizeWarningLimit: 1800,
  },
})
