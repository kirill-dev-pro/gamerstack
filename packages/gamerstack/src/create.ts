// `gamerstack new` and `gamerstack skills`: a game that runs, and the
// instructions of this version for the agent that changes it.
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The package's own directory, from `src` as well as from `dist`. */
const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SKILLS = '.agents/skills'
const SKILL = `${SKILLS}/gamerstack`

const START = '<!-- gamerstack:skills -->'
const END = '<!-- /gamerstack:skills -->'
// Agents read AGENTS.md before they search for anything.
const POINTER = `${START}
## Gamerstack

This is a multiplayer game on Gamerstack. Before you change its rules, its
rooms, the page or how it is deployed, read \`${SKILL}/SKILL.md\`.
${END}`

async function readIfThere(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort()
}

function withPointer(current: string | null): string {
  if (!current?.trim()) return `# Agent guide\n\n${POINTER}\n`
  const start = current.indexOf(START)
  const end = current.indexOf(END)
  if (start === -1 || end < start) return `${current.trimEnd()}\n\n${POINTER}\n`
  return current.slice(0, start) + POINTER + current.slice(end + END.length)
}

/**
 * Writes the skill and the line in AGENTS.md that leads to it. Returns the
 * files that differed; with `check` it only looks.
 */
export async function installSkills(
  directory: string,
  { check = false } = {},
): Promise<string[]> {
  const source = join(PACKAGE, 'skills')
  const wanted = new Map<string, string>()
  for (const file of await filesUnder(source))
    wanted.set(
      `${SKILLS}/${file.replaceAll('\\', '/')}`,
      await readFile(join(source, file), 'utf8'),
    )
  wanted.set(
    'AGENTS.md',
    withPointer(await readIfThere(join(directory, 'AGENTS.md'))),
  )
  // Claude Code reads CLAUDE.md. One that exists is the person's own.
  if ((await readIfThere(join(directory, 'CLAUDE.md'))) === null)
    wanted.set('CLAUDE.md', '@AGENTS.md\n')

  const changed: string[] = []
  for (const [file, text] of wanted) {
    const path = join(directory, file)
    if ((await readIfThere(path)) === text) continue
    changed.push(file)
    if (check) continue
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  return changed
}

/** Kept here: npm leaves files with this name out of a package. */
const GITIGNORE = `node_modules
dist
.gamerstack/
.env
.env.*
.DS_Store
`

/** Writes the starter game into a new or empty directory; returns its path. */
export async function createGame(
  target: string,
  version: string,
): Promise<string> {
  const directory = resolve(target)
  await mkdir(directory, { recursive: true })
  const taken = (await readdir(directory)).filter(
    // What an agent or `git init` leaves in a directory before the game.
    (name) => !name.startsWith('.') && !/^(AGENTS|CLAUDE)\.md$/.test(name),
  )
  if (taken.length > 0)
    throw new Error(`${directory} is not empty: it has ${taken.join(', ')}`)

  await cp(join(PACKAGE, 'template'), directory, { recursive: true })
  const manifest = join(directory, 'package.json')
  const name =
    basename(directory)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'game'
  await writeFile(
    manifest,
    (await readFile(manifest, 'utf8'))
      .replace('"name": "starter"', `"name": "${name}"`)
      .replace('"workspace:*"', `"^${version}"`),
  )
  const ignored = await readIfThere(join(directory, '.gitignore'))
  await writeFile(
    join(directory, '.gitignore'),
    ignored ? `${ignored.trimEnd()}\n${GITIGNORE}` : GITIGNORE,
  )
  await installSkills(directory)
  return directory
}
