// Writing a map source as Raw Front's editor reads it.
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// Writes the map source: one object a line, each shape of a trigger on a line of its own, numbered in file order.
export function writeSource(path, objects) {
  let number = 0
  const numbered = ({ kind, ...rest }) => ({ number: ++number, kind, ...rest })
  const entries = objects.map((object) => {
    if (!object.shapes) return `    ${JSON.stringify(numbered(object))}`
    const { shapes, ...head } = numbered(object)
    const inner = shapes.map((s) => `      ${JSON.stringify(numbered(s))}`).join(',\n')
    return `    ${JSON.stringify(head).slice(0, -1)},"shapes":[\n${inner}\n    ]}`
  })
  const header = '// Converted from CoD2 by cod2-server\'s tools/rawfrontexport.\n'
  const text = `${header}{\n  "$schema": "https://docs.rawfront.com/schemas/map-source.schema.json",\n  "next_number": ${number + 1},\n  "objects": [\n${entries.join(',\n')}\n  ]\n}\n`
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

// Names each copy of a CoD2 name used more than once <name>_<n>, from 0 in file order, but the names `numbered`.
// Raw Front would number them <name><n> itself, which clashes with CoD2's own names such as the teleports' tp and
// their targets tp1 and tp2; the spawns, which no CoD2 name is, keep Raw Front's numbering.
export function nameCopiesApart(objects, numbered) {
  const all = objects.flatMap((object) => [object, ...(object.shapes ?? [])]).filter((o) => o.name && !numbered.has(o.name))
  for (const [name, copies] of Map.groupBy(all, (o) => o.name)) if (copies.length > 1) copies.forEach((o, n) => { o.name = `${name}_${n}` })
}
