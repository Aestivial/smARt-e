import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@pixiv/three-vrm')) return 'three-vrm';
          if (id.includes('node_modules/three/examples/jsm/loaders/')) return undefined;
          if (id.includes('node_modules/three/examples/jsm/utils/')) return undefined;
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/peerjs')) return 'peerjs';
          if (id.includes('node_modules/qrcode')) return 'qrcode';
          return undefined;
        },
      },
    },
  },
});
