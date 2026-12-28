import { defineConfig } from 'vite'

// Relative addresses: the page lives at /gamerstack/ on GitHub Pages.
export default defineConfig({ base: './', server: { port: 4310 } })
