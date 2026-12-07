import react from '@vitejs/plugin-react'
import os from 'node:os'
import type { ProxyOptions } from 'vite'
import { defineConfig } from 'vitest/config'
import { schemaValidators } from './schemaValidators.ts'
import { vitestWorkers } from './vitestWorkers.ts'

const serverUrl = process.env.AXIS_SERVER_URL ?? 'http://localhost:5206'

// Studio reconnects on 502, 503 and 504. Vite would answer 500 while the server restarts.
function answerBadGateway(proxy: Parameters<NonNullable<ProxyOptions['configure']>>[0]) {
  proxy.on('error', (_error, _request, response) => {
    if ('writeHead' in response && !response.headersSent) {
      response.writeHead(502).end()
    }
  })
}

export default defineConfig({
  plugins: [schemaValidators(), react()],
  build: {
    // The server hosts the built SPA from its web root.
    outDir: '../src/Axis.Server/wwwroot',
    emptyOutDir: true,
    // font-src 'self' blocks data: fonts, so font files always stay files.
    assetsInlineLimit: (file: string) => (/\.woff2?$/.test(file) ? false : undefined),
    rolldownOptions: {
      output: {
        // The designers and a table's reordering share the drag and drop library. It loads with the first Design tab or the first
        // table with `reorder`, never with the main bundle.
        // The graph layout library elkjs loads with the first process graph or contract lifecycle a page draws.
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'DragAndDrop', test: /[\\/]node_modules[\\/]@dnd-kit[\\/]/ },
            { name: 'ProcessLayout', test: /[\\/]node_modules[\\/]elkjs[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': { target: serverUrl, configure: answerBadGateway },
      '/health': { target: serverUrl, configure: answerBadGateway },
      '/licences.json': { target: serverUrl, configure: answerBadGateway },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Form tests type through many fields. With one worker per test file they come close to the
    // 5 second default on a busy machine.
    testTimeout: 15000,
    // The worker count rule: docs/development.md#unit-tests
    maxWorkers: vitestWorkers(os.freemem(), os.availableParallelism()),
  },
})
