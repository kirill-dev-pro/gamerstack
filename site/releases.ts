// Prints releases/*.md into the page of release notes, newest first. GitHub
// shows the same files, so what they link to has a full address.
import type { Plugin } from 'vite'

import { Marked, type Token, type Tokens } from 'marked'
import { readdir, readFile } from 'node:fs/promises'

import { editor } from './code.ts'

const FOLDER = new URL('../releases/', import.meta.url)
const HEAD = /^<!-- (\d{4}-\d\d-\d\d) \| (.+) -->\n/

async function release(file: string): Promise<string> {
  const version = file.replace(/\.md$/, '')
  const text = await readFile(new URL(file, FOLDER), 'utf8')
  const [head, date, title] = HEAD.exec(text) ?? []
  if (!head) throw new Error(`${file} must begin with <!-- date | title -->`)

  const windows = new Map<Token, string>()
  const marked = new Marked({
    async: true,
    async walkTokens(token) {
      // The version is the heading above them.
      if (token.type === 'heading') token.depth++
      if (token.type !== 'code') return
      // ```ts main.ts names the file, and GitHub reads only the first word.
      const [lang = 'txt', file] = (token as Tokens.Code).lang?.split(' ') ?? []
      const name = file ?? (lang === 'sh' ? 'terminal.sh' : `game.${lang}`)
      windows.set(token, await editor(name, token.text))
    },
    renderer: { code: (token) => windows.get(token)! },
  })
  const day = new Date(date!).toLocaleDateString('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
  return `<section id="v${version}">
    <h2>${version}: ${title}</h2>
    <p class="meta"><time datetime="${date}">${day}</time></p>
    ${await marked.parse(text.slice(head.length))}
  </section>`
}

export function releases(): Plugin {
  return {
    name: 'releases',
    transformIndexHtml: {
      order: 'pre',
      async handler(html) {
        const mark = '<div data-releases></div>'
        if (!html.includes(mark)) return html
        const files = (await readdir(FOLDER)).filter((f) => f.endsWith('.md'))
        files.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
        const sections = await Promise.all(files.map(release))
        // As a function: `$` in the code must stay as it is.
        return html.replace(mark, () => sections.join('\n'))
      },
    },
  }
}
