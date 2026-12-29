// Prints the files of src/guide into the article, coloured, in an editor
// window: `<div data-code="game.ts"></div>`.
import type { Plugin } from 'vite'

import { readFile } from 'node:fs/promises'
import { codeToHtml } from 'shiki'

const LANGUAGES: Record<string, string> = { ts: 'ts', html: 'html' }

export function code(): Plugin {
  return {
    name: 'guide-code',
    transformIndexHtml: {
      order: 'pre',
      async handler(html) {
        const parts = html.split(/<div data-code="([\w.]+)"><\/div>/)
        for (let i = 1; i < parts.length; i += 2) {
          const file = parts[i]!
          const url = new URL(`./src/guide/${file}`, import.meta.url)
          const source = (await readFile(url, 'utf8')).trim()
          const lines = await codeToHtml(source, {
            lang: LANGUAGES[file.split('.').at(-1)!] ?? 'text',
            theme: 'dark-plus',
          })
          parts[i] =
            `<div class="editor${file.endsWith('.txt') ? ' editor--text' : ''}"><div class="editor__bar"><i></i><i></i><i></i>` +
            `<span>${file}</span><button type="button">Copy</button></div>` +
            `${lines}</div>`
        }
        return parts.join('')
      },
    },
  }
}
