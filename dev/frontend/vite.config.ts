import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const port = parseInt(env.FRONTEND_PORT || '31010')
  const extraAllowedHosts = (env.FRONTEND_ALLOWED_HOSTS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

  return {
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: port,
      host: '0.0.0.0',
      proxy: {
        '/api': {
          target: 'http://localhost:31020',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, '/v1'),
        },
      },
      allowedHosts: [
        '.www.higo.world',
        'www.higo.world',
        'localhost',
        '127.0.0.1',
        '8.135.10.48',
        ...extraAllowedHosts,
      ]
    },
    preview: {
      port: port,
      host: '0.0.0.0',
    },
    build: {
      outDir: 'dist',
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) {
              return undefined
            }

            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
              return 'vendor-react'
            }

            if (
              id.includes('node_modules/@mui/') ||
              id.includes('node_modules/@emotion/')
            ) {
              return 'vendor-mui'
            }

            if (id.includes('node_modules/@xterm/')) {
              return 'vendor-xterm'
            }

            if (id.includes('node_modules/react-router/')) {
              return 'vendor-router'
            }

            return undefined
          },
        },
      },
    },
  }
})
