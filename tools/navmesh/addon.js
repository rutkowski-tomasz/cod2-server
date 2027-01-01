// mapview add-on that draws `navmesh`, which navmesh.js puts above it: polygons by stance, links by type.
const { scene, toThree, addLegend } = window.mapview
const { nav, manual } = navmesh

const STANCES = { 1: 0x2ecc71, 2: 0x3498db, 4: 0x9b59b6 }
const LINKS = { 1: 0xffffff, 2: 0xffffff, 4: 0xffffff, 8: 0xf1c40f, 16: 0x48dbfb, 32: 0xff9f43 }
const MANUAL = 0xff4757
const LIFT = 11 // Uneven floor rises up to PLANE_TOLERANCE of navmesh_bake.cpp above its polygon
const DRAW_LAST = 1e6 // After the map's blended layers, which would cover it

const heightAt = (p, x, y) => p.z + (x - p.min[0]) * p.slope[0] + (y - p.min[1]) * p.slope[1] + LIFT

for (const type of Object.keys(STANCES)) {
  const faces = []
  const edges = []
  for (const p of nav.polygons) {
    if (p.type !== Number(type)) continue
    // Cells of one polygon end half a cell short of its neighbour's
    const [x0, y0, x1, y1] = [p.min[0] - 3, p.min[1] - 3, p.max[0] + 3, p.max[1] + 3]
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => toThree(x, y, heightAt(p, x, y)))
    for (const i of [0, 1, 2, 0, 2, 3]) faces.push(...corners[i].toArray())
    for (let i = 0; i < 4; i++) edges.push(...corners[i].toArray(), ...corners[(i + 1) % 4].toArray())
  }
  add(new THREE.Mesh(geometry(faces), new THREE.MeshBasicMaterial({ color: STANCES[type], transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })))
  add(new THREE.LineSegments(geometry(edges), new THREE.LineBasicMaterial({ color: STANCES[type], transparent: true, opacity: 0.8 })))
}

for (const link of nav.links) drawLink(link, LINKS[link.type] ?? MANUAL)
for (const link of manual) drawLink(link, MANUAL)
addLegend('navmesh: green stand, blue crouch, purple prone · links: white drop, yellow ladder, cyan jump, orange mantle, red manual')

// An arc from where the move starts to where it lands, with a cone at its end.
function drawLink({ from, takeoff, to }, color) {
  const top = Math.max(takeoff[2], to[2]) + 20
  const points = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8
    const z = (1 - t) ** 2 * takeoff[2] + 2 * t * (1 - t) * top + t ** 2 * to[2]
    return [takeoff[0] + (to[0] - takeoff[0]) * t, takeoff[1] + (to[1] - takeoff[1]) * t, z + LIFT]
  })
  drawLine([[from[0], from[1], from[2] + LIFT], ...points], color)
  const [before, end] = points.slice(-2).map((p) => toThree(...p))
  const cone = new THREE.Mesh(new THREE.ConeGeometry(3, 10, 6), new THREE.MeshBasicMaterial({ color, transparent: true }))
  cone.position.copy(end)
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(before).normalize())
  add(cone)
}

function drawLine(points, color) {
  add(new THREE.Line(geometry(points.flatMap((p) => toThree(...p).toArray())), new THREE.LineBasicMaterial({ color, transparent: true })))
}

function add(object) {
  object.renderOrder = DRAW_LAST
  scene.add(object)
}

function geometry(positions) {
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
}
