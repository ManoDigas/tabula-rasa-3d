import { defineConfig } from 'vite';

const ollamaProxy = {
  '/ollama-proxy': {
    target: 'http://127.0.0.1:11434',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/ollama-proxy/, ''),
  },
};

export default defineConfig({
  server: {
    proxy: ollamaProxy,
  },
  preview: {
    proxy: ollamaProxy,
  },
});
