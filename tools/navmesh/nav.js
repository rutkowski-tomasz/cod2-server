// Reads the .nav files navmeshBake writes: structs of server/extra/navmesh.hpp as 32-bit little endian.
const POLYGON = 8 * 4
const PORTAL = 6 * 4
const LINK = 13 * 4

export const TYPES = { walk: 1, crouch: 2, prone: 4, ladder: 8, jump: 16, mantle: 32 }

export function typeName(type) {
  return Object.keys(TYPES).find((name) => TYPES[name] === type) ?? String(type)
}

export function readNav(buf) {
  if (buf.toString('latin1', 0, 4) !== 'CNAV' || buf.readInt32LE(4) !== 1) throw new Error('not a version 1 .nav file')
  const [polygons, portals, links] = [8, 12, 16].map((at) => buf.readInt32LE(at))
  let at = 20
  const next = (size, read) => { const item = read((i) => buf.readFloatLE(at + i * 4), (i) => buf.readInt32LE(at + i * 4)); at += size; return item }
  const nav = {
    polygons: Array.from({ length: polygons }, () => next(POLYGON, (f, i) => ({ min: [f(0), f(1)], max: [f(2), f(3)], z: f(4), slope: [f(5), f(6)], type: i(7) }))),
    portals: Array.from({ length: portals }, () => next(PORTAL, (f, i) => ({ polygons: [i(0), i(1)], axis: i(2), at: f(3), low: f(4), high: f(5) }))),
    links: Array.from({ length: links }, () => next(LINK, (f, i) => ({ from: [f(0), f(1), f(2)], takeoff: [f(3), f(4), f(5)], to: [f(6), f(7), f(8)], type: i(9), cost: f(10), polygons: [i(11), i(12)] }))),
  }
  if (at !== buf.length) throw new Error(`.nav file is ${buf.length} bytes instead of ${at}`)
  return nav
}

// The lines of a .links file, as navmeshLoad reads them.
export function readLinks(text) {
  return text.split('\n').flatMap((line, i) => {
    const words = line.replace(/\/\/.*/, '').trim().split(/\s+/)
    if (!words[0]) return []
    const type = TYPES[words[0]] ?? Number(words[0])
    const numbers = words.slice(1, 7).map(Number)
    const options = words.slice(7)
    if (!(type > 0) || numbers.length < 6 || numbers.some(Number.isNaN) || !options.every((o) => /^(both|cost=[\d.]+)$/.test(o))) throw new Error(`line ${i + 1} is not a link: ${line}`)
    const [from, to] = [numbers.slice(0, 3), numbers.slice(3)]
    const link = { from, takeoff: from, to, type }
    return options.includes('both') ? [link, { from: to, takeoff: to, to: from, type }] : [link]
  })
}

// The areas a bot can walk around in and get back from, largest first. `isReached` and `isLeft` say whether one
// gets there from the largest and back. A manual link joins the polygons closest to its ends.
export function findParts(nav, manual = []) {
  const nexts = nav.polygons.map(() => [])
  for (const { polygons: [a, b] } of nav.portals) { nexts[a].push(b); nexts[b].push(a) }
  for (const { polygons: [a, b] } of nav.links) nexts[a].push(b)
  for (const { from, to } of manual) nexts[closest(nav, from)].push(closest(nav, to))
  const befores = nexts.map(() => [])
  nexts.forEach((list, from) => { for (const to of list) befores[to].push(from) })

  const partOf = new Int32Array(nexts.length).fill(-1)
  const parts = []
  for (const start of finishOrder(nexts).reverse()) {
    if (partOf[start] >= 0) continue
    const members = spread([start], befores, (i) => partOf[i] < 0)
    for (const i of members) partOf[i] = parts.length
    parts.push(members)
  }

  parts.sort((a, b) => sum(b, nav) - sum(a, nav))
  const reached = new Set(spread([parts[0][0]], nexts))
  const leading = new Set(spread([parts[0][0]], befores))
  return parts.map((members) => {
    const largest = nav.polygons[members.reduce((best, i) => (area(nav.polygons[i]) > area(nav.polygons[best]) ? i : best))]
    const [x, y] = [0, 1].map((axis) => (largest.min[axis] + largest.max[axis]) / 2)
    return { area: sum(members, nav), center: [x, y, heightAt(largest, x, y)].map(Math.round), isReached: reached.has(members[0]), isLeft: leading.has(members[0]) }
  })
}

export function heightAt(p, x, y) {
  return p.z + (x - p.min[0]) * p.slope[0] + (y - p.min[1]) * p.slope[1]
}

// Polygons span the centres of their cells, which are 6 units wide
function area(p) {
  return (p.max[0] - p.min[0] + 6) * (p.max[1] - p.min[1] + 6)
}

function sum(members, nav) {
  return members.reduce((total, i) => total + area(nav.polygons[i]), 0)
}

function closest(nav, [x, y, z]) {
  const distances = nav.polygons.map((p) => {
    const [px, py] = [[x, 0], [y, 1]].map(([v, axis]) => Math.min(Math.max(v, p.min[axis]), p.max[axis]))
    return Math.hypot(px - x, py - y, heightAt(p, px, py) - z)
  })
  return distances.indexOf(Math.min(...distances))
}

function spread(from, nexts, isAllowed = () => true) {
  const seen = new Set(from)
  for (const i of seen) for (const next of nexts[i]) if (isAllowed(next)) seen.add(next)
  return [...seen]
}

function finishOrder(nexts) {
  const seen = new Uint8Array(nexts.length)
  const order = []
  for (let start = 0; start < nexts.length; start++) {
    if (seen[start]) continue
    seen[start] = 1
    const stack = [[start, 0]]
    while (stack.length) {
      const top = stack.at(-1)
      const next = nexts[top[0]][top[1]++]
      if (next === undefined) order.push(stack.pop()[0])
      else if (!seen[next]) { seen[next] = 1; stack.push([next, 0]) }
    }
  }
  return order
}
