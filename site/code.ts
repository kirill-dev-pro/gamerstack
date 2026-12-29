// Prints the files of src/guide into the article, coloured, in an editor
// window: `<div data-code="game.ts"></div>`.
import type { Plugin } from 'vite'

import { readFile } from 'node:fs/promises'
import { codeToHtml } from 'shiki'

const LANGUAGES: Record<string, string> = {
  ts: 'ts',
  html: 'html',
  sh: 'sh',
}

/** `source`, coloured, in an editor window named `name`. */
export async function editor(name: string, source: string): Promise<string> {
  const lang = name.split('.').at(-1)!
  const lines = await codeToHtml(source.trim(), {
    lang: LANGUAGES[lang] ?? 'text',
    theme: 'dark-plus',
  })
  return (
    `<div class="editor${lang === 'txt' ? ' editor--text' : ''}"><div class="editor__bar"><i></i><i></i><i></i>` +
    `<span>${name}</span><button type="button">Copy</button></div>` +
    `${lines}</div>`
  )
}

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
          parts[i] = await editor(file, await readFile(url, 'utf8'))
        }
        return parts.join('')
      },
    },
  }
}
