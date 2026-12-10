// Where converted files come from, for the repo's ASSETS.md: the iwds and folders each asset's sources were read from,
// those of CoD2's own game (cod2-binaries: its iw_*.iwd, localized_*_iw*.iwd and the rest) marked as Activision's, to
// be replaced.
import { writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'

// What an asset is made of; other reads, as sound aliases' tables, make no file.
const SOURCE = /^(images|sound|xmodel|xmodelparts|xmodelsurfs|xanim|maps|fx)\//i

// `search` noting the iwd or folder each source it reads comes from, in `read`.
export function recording(search) {
  const read = new Set()
  return {
    read: (name) => {
      const first = search.readAll(name).next().value
      if (first && SOURCE.test(name)) read.add(first.path)
      return first?.buf ?? null
    },
    *readAll(name) {
      let isFirst = true
      for (const found of search.readAll(name)) {
        if (isFirst && SOURCE.test(name)) read.add(found.path)
        isFirst = false
        yield found
      }
    },
    list: (prefix) => search.list(prefix),
    // Notes a source read before, by another recording.
    note: (source) => read.add(source),
    sources: read,
  }
}

const isActivisions = (source) => /\/cod2-binaries\//.test(source)

// Writes `<repo>/ASSETS.md`: each of `assets`, `{ name, files, sources }`, its files and where they come from.
export function writeAssetsFile(repo, assets) {
  const source = (path) => `${path.replace(/^.*\/Dev\//, '~/Dev/')}${isActivisions(path) ? ' (**Activision\'s**)' : ''}`
  const rows = assets.map(({ name, files, sources }) => [
    `## ${name}`,
    '',
    `From ${[...sources].sort().map(source).join(', ') || 'nothing read'}.`,
    '',
    ...files.map((file) => `- \`${relative(repo, file)}\``),
    '',
  ])
  const text = [
    '# Assets',
    '',
    'Written by cod2-server\'s `tools/rawfrontexport` `all`; never edit it by hand. Each converted asset, where its sources',
    'come from and the files it wrote. Sources from CoD2\'s own game, `cod2-binaries`, are **Activision\'s**: they are to',
    'be replaced before the mod is released.',
    '',
    ...rows.flat(),
  ].join('\n')
  writeFileSync(join(repo, 'ASSETS.md'), text)
}
