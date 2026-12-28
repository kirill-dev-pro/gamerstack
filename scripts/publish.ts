// Publishes the package when its version is ahead of the one on npm. Run by
// .github/workflows/publish.yml on every push to main; safe to run again.
//
// bun scripts/publish.ts [--dry-run]
import { join } from 'node:path'

const REGISTRY = process.env.PUBLISH_REGISTRY ?? 'https://registry.npmjs.org'

export function shouldPublish(local: string, published: string): boolean {
  return Bun.semver.order(local, published) === 1
}

/** `latest`, or the word of a prerelease: 1.0.0-beta.1 goes to `beta`. */
export function distTag(version: string): string {
  return /-([a-z]+)/.exec(version)?.[1] ?? 'latest'
}

async function publishedVersion(name: string, tag: string): Promise<string> {
  const response = await fetch(`${REGISTRY}/${name}`)
  if (!response.ok)
    throw new Error(`${name} on ${REGISTRY}: HTTP ${response.status}`)
  const { 'dist-tags': tags } = (await response.json()) as {
    'dist-tags': Record<string, string>
  }
  return tags[tag] ?? tags.latest ?? '0.0.0'
}

if (import.meta.main) {
  const cwd = join(import.meta.dir, '../packages/gamerstack')
  const { name, version } = (await Bun.file(
    join(cwd, 'package.json'),
  ).json()) as { name: string; version: string }
  const tag = distTag(version)
  const published = await publishedVersion(name, tag)
  if (shouldPublish(version, published)) {
    console.log(`publish ${name}@${version}, npm has ${published}`)
    const args = ['publish', '--access', 'public', '--tag', tag]
    // Provenance needs the identity of a CI run.
    if (process.env.CI) args.push('--provenance')
    if (process.argv.includes('--dry-run')) args.push('--dry-run')
    const npm = Bun.spawn(['npm', ...args], {
      cwd,
      stdout: 'inherit',
      stderr: 'inherit',
    })
    process.exit(await npm.exited)
  }
  console.log(`nothing to do: ${name}@${version}, npm has ${published}`)
}
