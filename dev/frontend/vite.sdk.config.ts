import { defineConfig } from 'vite'
import path from 'path'

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'public/sdk',
    emptyOutDir: false,
    minify: 'esbuild',
    lib: {
      entry: path.resolve(__dirname, 'src/features/embed-sdk/index.ts'),
      name: 'HigoEmbed',
      formats: ['iife'],
      fileName: () => 'higo-embed.v1.0.0.min.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
})
