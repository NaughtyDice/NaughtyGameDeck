import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { context as esbuildContext, build as esbuildBuild } from 'esbuild';
import { defineConfig, type Plugin } from 'vite';
import electron from 'vite-plugin-electron/simple';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(projectRoot, 'src'),
  base: './',
  publicDir: false,
  resolve: {
    alias: {
      buttplug: path.join(projectRoot, 'node_modules/buttplug/dist/web/buttplug.mjs'),
    },
  },
  server: {
    fs: {
      allow: [projectRoot],
    },
  },
  build: {
    outDir: path.join(projectRoot, 'dist'),
    emptyOutDir: true,
  },
  plugins: [
    {
      name: 'ngd-dev-csp',
      transformIndexHtml(html, context) {
        if (!context.server) {
          return html;
        }
        return html.replace(
          "connect-src 'self' ws://127.0.0.1:12345 https://raw.githubusercontent.com;",
          "connect-src 'self' ws://127.0.0.1:12345 https://raw.githubusercontent.com ws://localhost:* http://localhost:* ws://127.0.0.1:* http://127.0.0.1:*;",
        );
      },
    },
    electron({
      main: {
        entry: path.join(projectRoot, 'electron/main.ts'),
        vite: {
          build: {
            outDir: path.join(projectRoot, 'dist'),
            emptyOutDir: false,
            rollupOptions: {
              external: ['electron', 'buttplug'],
            },
          },
        },
      },
      preload: {
        input: path.join(projectRoot, 'electron/preload.ts'),
        vite: {
          build: {
            outDir: path.join(projectRoot, 'dist'),
            emptyOutDir: false,
          },
        },
      },
    }),
    gamePreloadPlugin(projectRoot),
  ],
});

function gamePreloadPlugin(projectRoot: string): Plugin {
  const options = {
    entryPoints: [path.join(projectRoot, 'electron/game-preload.ts')],
    outfile: path.join(projectRoot, 'dist/game-preload.mjs'),
    bundle: true,
    format: 'cjs' as const,
    platform: 'node' as const,
    target: 'es2022',
    external: ['electron'],
    loader: { '.css': 'text' as const },
    logLevel: 'silent' as const,
  };
  return {
    name: 'ngd-game-preload',
    configureServer() {
      void esbuildContext(options).then((ctx) => ctx.watch());
    },
    async closeBundle() {
      await esbuildBuild(options);
    },
  };
}
