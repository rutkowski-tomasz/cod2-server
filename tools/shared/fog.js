import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// The code of the map's script, maps/mp/<name>.gsc in the map's sources or else in `scriptDir`, its comments left
// out; null when it has none.
export function readMapScript(name, search, scriptDir) {
  const file = scriptDir && join(scriptDir, `${name}.gsc`)
  const script = search.read(`maps/mp/${name}.gsc`) ?? (file && existsSync(file) ? readFileSync(file) : null)
  if (!script) return null
  return script.toString('latin1').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
}

// The fog the map's script sets: its first setExpFog or setCullFog called with numbers.
export function readFog(name, search, scriptDir) {
  const code = readMapScript(name, search, scriptDir)
  if (!code) return null
  for (const [, kind, args] of code.matchAll(/\bset(exp|cull)fog\s*\(([^)]*)\)/gi)) {
    const n = args.split(',').map((a) => (a.trim() ? +a : NaN))
    if (n.some(Number.isNaN)) continue
    const k = kind.toLowerCase()
    if (k === 'exp' && n.length >= 4) return { kind: 'exp', density: n[0], color: n.slice(1, 4) }
    if (k === 'cull' && n.length >= 5) return { kind: 'cull', near: n[0], far: n[1], color: n.slice(2, 5) }
  }
  return null
}
