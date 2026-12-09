// Writes a mapview add-on drawing nL's spots of a map, read straight from the CSVs in CoD's inches, as mark.mjs
// draws them in Raw Front. node addon.mjs <csv folder> <map> <rotation id> > addon.js
import { readFileSync } from 'node:fs'
const [folder, map, mapId] = process.argv.slice(2)
const rows = (table) => {
  const [header, ...lines] = readFileSync(`${folder}/cod2_zom_${table}.csv`, 'utf8').trim().split(/\r?\n/)
  const columns = header.split(',')
  return lines.map((line) => Object.fromEntries(line.split(',').map((v, i) => [columns[i], +v || v])))
}
const k = (v) => v / 1000
const spots = [
  ...rows('hqs').filter((r) => r.mapName === map).map((r) => ({ kind: 'hq', o: [k(r.origin0), k(r.origin1), k(r.origin2)], radius: k(r.radius) })),
  ...rows('mysterybox').filter((r) => r.mapId === +mapId).map((r) => ({ kind: 'mystery_box', o: [k(r.org0), k(r.org1), k(r.org2)], yaw: k(r.ang1) })),
  ...rows('surprise').filter((r) => r.mapName === map).map((r) => ({ kind: 'surprise_box', o: [k(r.origin0), k(r.origin1), k(r.origin2)], yaw: k(r.angles1) })),
  ...rows('waypoints_nodes').filter((r) => r.mapName === map).map((r) => ({ kind: 'waypoint', o: [k(r.origin0), k(r.origin1), k(r.origin2)] })),
]
process.stdout.write(`
const { scene, toThree } = window.mapview
const M = 39.3701
const colours = { hq: 0xff7a1a, mystery_box: 0x2fae3a, surprise_box: 0x5ab4e6, nose: 0xbbbbbb, waypoint: 0xbbbbbb }
const add = (geometry, colour, [x, y, z], up, yawDegrees, along = 0) => {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour }))
  const r = (yawDegrees ?? 0) * Math.PI / 180
  mesh.position.copy(toThree(x + Math.cos(r) * along, y + Math.sin(r) * along, z + up))
  mesh.rotation.y = r
  scene.add(mesh)
}
for (const s of ${JSON.stringify(spots)}) {
  if (s.kind === 'hq') add(new THREE.CylinderGeometry(s.radius, s.radius, 0.04 * M, 24), colours.hq, s.o, 0.02 * M)
  else if (s.kind === 'waypoint') add(new THREE.BoxGeometry(0.15 * M, 0.15 * M, 0.15 * M), colours.waypoint, s.o, 0.075 * M)
  else {
    const length = s.kind === 'mystery_box' ? 1 : 0.5
    add(new THREE.BoxGeometry(length * M, 0.5 * M, 0.5 * M), colours[s.kind], s.o, 0.25 * M, s.yaw)
    add(new THREE.BoxGeometry(0.2 * M, 0.2 * M, 0.2 * M), colours.nose, s.o, 0.4 * M, s.yaw, (length / 2 + 0.1) * M)
  }
}
`)
