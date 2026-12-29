import { defineConfig } from 'vite'

import { code } from './code.ts'
import { releases } from './releases.ts'

const page = (name: string) => new URL(name, import.meta.url).pathname

// Relative addresses work on any host.
export default defineConfig(({ command }) => ({
  base: './',
  plugins: [code(), releases()],
  server: { port: 4310 },
  define: {
    'import.meta.env.VITE_GAME_SERVER': JSON.stringify(
      process.env.VITE_GAME_SERVER ??
        (command === 'serve'
          ? 'http://localhost:3710'
          : 'https://tanks-eqje.vps.kcrz.dev'),
    ),
  },
  build: {
    rolldownOptions: {
      input: [
        page('index.html'),
        page('durak/index.html'),
        page('snakes/index.html'),
        page('race/index.html'),
        page('how-to-make-a-multiplayer-browser-game/index.html'),
        page('releases/index.html'),
      ],
    },
  },
}))
