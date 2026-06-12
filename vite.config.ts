import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api/exchange-rate': {
        target: 'https://api.frankfurter.app',
        changeOrigin: true,
        rewrite: (requestPath) => {
          const url = new URL(requestPath, 'http://localhost');
          const to = url.searchParams.get('to') || '';
          const date = url.searchParams.get('date') || 'latest';
          return `/${date}?from=JPY&to=${encodeURIComponent(to)}`;
        },
      },
    },
  },
  // base: process.env.VITE_BASE_PATH || '/invoice-management',
});
