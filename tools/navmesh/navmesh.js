#!/usr/bin/env node
// Bakes CoD2 navmeshes in the server's Docker image, and shows them over their map with mapview.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { readNav, readLinks, findParts, typeName } from './nav.js'

const HERE = import.meta.dirname
const OUT = join(HERE, '..', '..', 'out', 'navmesh')
const BINARIES = process.env.COD2_BINARIES ?? join(homedir(), 'Dev/cod2-binaries')
const LIBRARY_IWDS = join(homedir(), 'Dev/nl-cod2-library/src/iwds')
const USAGE = `usage:
  navmesh.js bake   <map…> [-o dir] [bake options]     bake <dir>/<map>.nav, also starting from the ends of <dir>/<map>.links
  navmesh.js info   <map…> [-o dir]                    polygons, links, and the parts bots cannot leave or reach
  navmesh.js view   <map> [-o dir] [mapview options]   interactive page with the mesh over the map
  navmesh.js render <map> [-o dir] [mapview options]   headless screenshot of it

<map>: a map's .iwd, a stock name like mp_harbor, or an nl-cod2-library name like mp_square
-o: folder of the .nav and .links files, out/navmesh unless given

bake options:
  --objects tdm,…   gametype objects (script_gameobjectname) the mod keeps, tdm unless given; the others are removed
  --image <name>    server image to bake in, ghcr.io/rutkowski-tomasz/cod2-server-1.3 unless given`

const [command, ...args] = process.argv.slice(2)
const maps = []
const mapviewOptions = []
let dir = OUT
let objects = 'tdm'
let image = 'ghcr.io/rutkowski-tomasz/cod2-server-1.3'
while (args.length) {
  const arg = args.shift()
  if (arg === '-o') dir = resolve(args.shift())
  else if (arg === '--objects') objects = args.shift()
  else if (arg === '--image') image = args.shift()
  else if (mapviewOptions.length || arg.startsWith('--')) mapviewOptions.push(arg)
  else maps.push(arg)
}
if (!maps.length || !['bake', 'info', 'view', 'render'].includes(command)) { console.error(USAGE); process.exit(1) }

if (command === 'bake') for (const map of maps) await bake(map)
else if (command === 'info') maps.forEach(info)
else show(maps[0])

function mapName(map) {
  return basename(map, '.iwd')
}

function files(map) {
  const [nav, links] = ['nav', 'links'].map((ext) => join(dir, `${mapName(map)}.${ext}`))
  return { nav, links, manual: existsSync(links) ? readLinks(readFileSync(links, 'utf8')) : [] }
}

// Runs the map with the navbake gametype, without a network. Reads the links first, so a typo fails before the bake.
async function bake(map) {
  const name = mapName(map)
  const { nav, links } = files(map)
  const work = mkdtempSync(join(tmpdir(), 'navmesh-'))
  const game = join(work, 'navbake')
  try {
    mkdirSync(join(game, 'maps/mp/gametypes'), { recursive: true })
    mkdirSync(join(game, 'navmesh'))
    copyFileSync(join(HERE, 'navbake.gsc'), join(game, 'maps/mp/gametypes/navbake.gsc'))
    if (existsSync(links)) copyFileSync(links, join(game, 'navmesh', basename(links)))
    const library = join(LIBRARY_IWDS, `${name}.iwd`)
    const iwd = map.endsWith('.iwd') ? map : existsSync(library) && library
    if (iwd) copyFileSync(iwd, join(game, `${name}.iwd`))

    const log = await runServer(work, name)
    for (const line of log.match(/^(navmesh: .*|.*script (compile|runtime) error.*)$/gm) ?? []) console.log(`${name}: ${line.replace(/^navmesh: /, '')}`)
    const baked = join(game, 'navmesh', `${name}.nav`)
    if (!existsSync(baked)) throw new Error(`${name} was not baked:\n${log.trim().split('\n').slice(-20).join('\n')}`)
    mkdirSync(dir, { recursive: true })
    copyFileSync(baked, nav)
    console.log(nav)
  } finally {
    rmSync(work, { recursive: true })
  }
}

function runServer(work, map) {
  const script = `
    ln -s /binaries/1_0/iw_*.iwd /binaries/1_0/localized_english_*.iwd /cod2/main/
    ln -sf /binaries/1_3/*.iwd /cod2/main/
    exec env LD_PRELOAD=/cod2/libcod.so /cod2/cod2_lnxded +set dedicated 1 +set sv_cracked 1 +set developer 1 +set fs_basepath /cod2 +set fs_homepath /work +set fs_game navbake +set g_gametype navbake +set navbake_objects ${objects} +map ${map}`
  const docker = spawn('docker', ['--context', 'desktop-linux', 'run', '--rm', '--platform', 'linux/amd64', '--network', 'none', '--user', '0',
    '-v', `${work}:/work`, '-v', `${resolve(BINARIES)}:/binaries:ro`, '--entrypoint', 'bash', image, '-c', script], { stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  return new Promise((done, fail) => {
    for (const stream of [docker.stdout, docker.stderr]) stream.on('data', (chunk) => { log += chunk })
    docker.on('error', fail)
    docker.on('close', () => done(log))
  })
}

function info(map) {
  const { nav: file, manual } = files(map)
  const nav = readNav(readFileSync(file))
  const count = (links) => Object.entries(Object.groupBy(links, (l) => typeName(l.type))).map(([type, list]) => `${list.length} ${type}`).join(', ') || 'none'
  console.log(`${file}\npolygons: ${nav.polygons.length} (${count(nav.polygons)})\nlinks: ${count(nav.links)}\nmanual links: ${count(manual)}`)

  const [main, ...others] = findParts(nav, manual)
  console.log(`main part: ${main.area} square units around ${main.center.join(' ')}`)
  for (const part of others.filter((p) => p.area > 64 * 64)) {
    const ways = [part.isReached && 'reached from the main part', part.isLeft && 'leads to it'].filter(Boolean).join(', ') || 'cut off from the main part'
    console.log(`  ${String(part.area).padStart(9)} around ${part.center.join(' ')}: ${ways}`)
  }
}

function show(map) {
  const { nav, manual } = files(map)
  mkdirSync(OUT, { recursive: true })
  const addon = join(OUT, `${mapName(map)}.addon.js`)
  const data = JSON.stringify({ nav: readNav(readFileSync(nav)), manual })
  writeFileSync(addon, `const navmesh = ${data}\n${readFileSync(join(HERE, 'addon.js'), 'utf8')}`)
  const shown = spawnSync(process.execPath, [join(HERE, '../mapview/mapview.js'), command, map, '--addon', addon, '-o', join(OUT, `${mapName(map)}.${command === 'view' ? 'html' : 'png'}`), ...mapviewOptions], { stdio: 'inherit' })
  process.exitCode = shown.status
}
