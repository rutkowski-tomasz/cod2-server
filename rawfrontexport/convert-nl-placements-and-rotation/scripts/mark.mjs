// Draws a map's placements.jsonc into a throwaway copy of its source, as boxes, for a screenshot.
// node mark.mjs <repo> <map>
import { readFileSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const [repo, map] = process.argv.slice(2)
const source = `${repo}/content/maps/${map}/${map}.map.jsonc`
copyFileSync(`${repo}/../${map}.map.jsonc.orig`, source)
const { placements } = JSON.parse(readFileSync(`${repo}/nl-infected/maps/${map}/placements.jsonc`, 'utf8').replace(/^\/\/.*\n/, ''))
const edit = (...args) => execFileSync('/usr/local/bin/rawfront-tools', ['edit', source, ...args], { cwd: repo }).toString().trim()
const at = ([x, y, z], up) => `${x},${y + up},${z}`
const ahead = ([x, y, z], yaw, distance, up) => { const r = yaw * Math.PI / 180; return [x + Math.sin(r) * distance, y + up, z + Math.cos(r) * distance].join(',') }
for (const p of placements) {
  if (p.kind === 'hq') {
    const n = edit('box', '--position', at(p.position, 0.02), '--size', `${2 * p.radius},0.04,${2 * p.radius}`, '--material', 'materials/dev_orange')
    edit('cylinder', n, '--sides', '24', '--along', 'y')
  } else if (p.kind === 'mystery_box' || p.kind === 'surprise_box') {
    const [length, material] = p.kind === 'mystery_box' ? [1, 'materials/green_plastic'] : [0.5, 'materials/pool_tiles']
    edit('box', '--position', at(p.position, 0.25), '--size', `0.5,0.5,${length}`, '--yaw', `${p.yaw}`, '--material', material)
    edit('box', '--position', ahead(p.position, p.yaw, length / 2 + 0.1, 0.4), '--size', '0.2,0.2,0.2', '--yaw', `${p.yaw}`, '--material', 'materials/dev_grey')
  } else if (p.kind === 'waypoint') {
    edit('box', '--position', at(p.position, 0.075), '--size', '0.15,0.15,0.15', '--material', 'materials/dev_grey')
  }
}
