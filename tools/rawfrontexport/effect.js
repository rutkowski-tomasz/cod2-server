// A CoD2 effect (`.efx`) as a Raw Front effect file (`modding/effects.md`), by IN-114's CoD2 key table: each element's
// keys as fxview's sim.js reads them (shared/efx-normalize.js), into `content/effects/<name>.effect.jsonc`, its materials' images as
// PNGs beside it, the xmodels its model particles draw as props and the effects it runs converted too. What Raw Front
// 0.17's format cannot say is dropped and warned of.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEfx } from '../shared/efx-parse.js'
import { normalizeElement } from '../shared/efx-normalize.js'
import { parseMaterial } from '../shared/material.js'
import { METRES_PER_INCH } from './axes.js'
import { writeIwiPng } from './materials.js'
import { writeStaticModel, propName } from './model.js'
import { assetName } from './names.js'
import { round } from './numbers.js'
import { recording } from './sources.js'

const DEGREES = Math.PI / 180
// Raw Front's limits (`modding/effects.md`, Limits): past them the import refuses the effect.
const LIMITS = { emitters: 16, lights: 4, marks: 4, runs: 8, textures: 4, models: 16, keys: 64, seconds: 60, metres: 100, textureName: 64 }
// A Line traced along the effect's forward stops this far, as fxview's TRACE_RANGE: 512 inches.
const TRACE_METRES = round(512 * METRES_PER_INCH, 1000)
// A light's candela at its peak for each square metre of its range: stock's muzzle flash, 200 cd reaching 6 m.
export const LIGHT_CANDELA_PER_SQUARE_METRE = 200 / 36
// CoD2 draws a sprite, a tail and a line `size` from its middle to each side (opencod2's rb_tess.c 450-465, 579-588,
// 815-817): Raw Front's `size` is the whole width.
const WIDTH_PER_SIZE = 2
// The keys and flags each element's conversion reads; any other one set is dropped and warned of. fxview reads past
// the element's name, a curve's form flags and useAlpha, so they are not warned of either.
const READ = new Set(['type', 'name', 'flags', 'spawnFlags', 'count', 'life', 'delay', 'origin', 'origin2', 'radius', 'height', 'rotation', 'gravity',
  'bounce', 'density', 'variance', 'velocity', 'angle', 'angleDelta', 'nonUniformScale', 'shaders', 'models', 'playfx', 'emitfx', 'impactfx',
  'rgb', 'rgbRand', 'alpha', 'alphaRand', 'size', 'sizeRand', 'size2', 'size2Rand', 'length', 'lengthRand', 'rotationDelta', 'rotationDeltaRand',
  'velocityX', 'velocityY', 'velocityZ', 'velocityXRand', 'velocityYRand', 'velocityZRand', 'velocity2X', 'velocity2Y', 'velocity2Z',
  'velocity2XRand', 'velocity2YRand', 'velocity2ZRand', 'sequenceStartFrameMode', 'sequenceFixedFrameValue', 'sequenceFixedFpsValue',
  'sequencePlayRateMode', 'sequenceLoopMode', 'sequenceLoopTimes', 'useAlpha', 'linear', 'nonlinear', 'random', 'parm'])
const READ_FLAGS = new Set(['useRandomColors', 'useRandomAlpha', 'useRandomSize', 'useRandomSize2', 'useRandomLength', 'useRandomRotationDelta',
  'useRandomVelocity', 'useRandomVelocity2', 'relative', 'usePhysics', 'impactKills', 'useModel', 'absoluteVel', 'absoluteVel2', 'emitFx',
  'impactFx', 'useAlpha', 'orgOnCylinder', 'orgOnSphere', 'axisFromSphere', 'evenDistribution', 'org2fromTrace', 'traceImpactFx'])
// Raw Front's blend of a material's (shared/material.js' blend of its technique set).
const BLENDS = { add: 'additive', multiply: 'multiply', distortion: 'distortion', blend: 'alpha' }
// The kind each CoD2 element that draws or runs is.
const KINDS = { Particle: 'sprite', OrientedParticle: 'oriented', Tail: 'tail', Line: 'beam', Emitter: 'none' }

// The effect file's path, as a mod names it, of the CoD2 effect `fx` (fx/muzzleflashes/heavy, with or without
// .efx): its path after fx/, its folders joined by _, under effects/.
export const effectPath = (fx) => `effects/${assetName(fxPath(fx).replace(/^fx\//i, '').replace(/\//g, '_'))}`
const fxPath = (fx) => fx.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.efx$/i, '')

// convertEffect's of `fx`, converted once a run, with `isNew` true the first time: `effects` keeps each effect
// converted, by its fx path, with the sources it was read from, noted again in `search` each time it is asked for, as
// convertSoundOnce does.
export function convertEffectOnce(fx, search, content, effects) {
  const key = fxPath(fx).toLowerCase()
  const isNew = !effects.has(key)
  if (isNew) {
    effects.set(key, { pending: true })
    const read = recording(search)
    effects.set(key, { ...convertEffect(fx, read, content, effects), sources: read.sources })
  }
  const converted = effects.get(key)
  for (const source of converted.sources ?? []) search.note?.(source)
  return { ...converted, isNew }
}

// Converts the CoD2 effect `fx` into `<content>/effects/`, with each effect it runs (convertEffectOnce, sharing
// `effects`, which marks the effects being converted). Gives its path as a mod names it, the effect as written, the
// files written, its runs' among them, and the warnings; or `{ why }`.
function convertEffect(fx, search, content, effects) {
  const text = search.read(`${fxPath(fx)}.efx`)
  if (!text) return { why: `no effect ${fxPath(fx)}` }
  const path = effectPath(fx)
  const name = path.slice('effects/'.length)
  const folder = join(content, 'effects')
  const files = []
  const warnings = []
  const images = new Map()
  // Material `material` read, or null, warned of.
  const materialOf = (material) => {
    const buf = search.read(`materials/${material}`)
    const parsed = buf && parseMaterial(buf)
    if (!parsed) warnings.push(`material ${material} ${buf ? 'does not read' : 'is missing'}`)
    return parsed
  }
  // Material `material`'s image as `<image><suffix>.png` beside the effect: its file name and the material, or null.
  const image = (material, suffix) => {
    const parsed = materialOf(material)
    if (!parsed) return null
    const image = `${assetName(parsed.image)}${suffix}`
    const file = `${fitted(name, image)}.png`
    if (!images.has(file)) {
      if (file !== `${image}.png`) warnings.push(`image ${image} named ${file}, as Raw Front's texture name ${name}_${image} passes ${LIMITS.textureName} bytes`)
      const written = writeIwiPng(search, parsed.image, join(folder, file))
      images.set(file, Boolean(written))
      if (written) files.push(join(folder, file))
      else warnings.push(`image ${parsed.image} of ${material} is missing`)
    }
    return images.get(file) ? { file, material: parsed } : null
  }
  // The path of effect `sub`, converted once a run, or null, warned of: one that comes back to an effect it is run
  // from is left out, as Raw Front refuses it.
  const run = (sub) => {
    const key = fxPath(sub).toLowerCase()
    if (effects.get(key)?.pending) return warnings.push(`its run of ${fxPath(sub)} comes back to an effect it is run from, left out`), null
    const converted = convertEffectOnce(sub, search, content, effects)
    if (converted.why) return converted.isNew && warnings.push(converted.why), null
    if (converted.isNew) {
      files.push(...converted.files)
      warnings.push(...converted.warnings.map((warning) => `${converted.path}: ${warning}`))
    }
    return converted.path
  }

  const effect = { emitters: [], lights: [], marks: [], runs: [] }
  const dropped = new Map()
  const drop = (what) => dropped.set(what, (dropped.get(what) ?? 0) + 1)
  for (const raw of parseEfx(text.toString('utf8')).elements) {
    const element = normalizeElement(raw)
    for (const key of Object.keys(raw)) if (!READ.has(key)) drop(key)
    for (const flag of [...element.flags, ...element.spawnFlags]) if (!READ_FLAGS.has(flag)) drop(flag)
    if (element.spawnRange && element.spawnRange[0] > 0) {
      warnings.push(`${element.type} ${element.name} shows only from ${element.spawnRange[0]} inches away, left out: Raw Front draws every element at every distance`)
      continue
    }
    if (element.type === 'Light') effect.lights.push(light(element, drop, warnings))
    else if (element.type === 'Decal') effect.marks.push(mark(element, image, warnings))
    else if (element.type === 'FxRunner') effect.runs.push(...runner(element, run, drop))
    else if (KINDS[element.type]) effect.emitters.push(...emitter(element, { image, materialOf, run }, models(element, search, content, files, warnings), warnings))
    else warnings.push(`${element.type} ${element.name}: Raw Front has no such element, left out`)
  }
  for (const [what, count] of dropped) warnings.push(`dropped ${what}${count > 1 ? ` (${count} elements)` : ''}`)
  for (const [list, most] of [['emitters', LIMITS.emitters], ['lights', LIMITS.lights], ['marks', LIMITS.marks], ['runs', LIMITS.runs]]) {
    effect[list] = effect[list].filter(Boolean)
    if (effect[list].length > most) warnings.push(`${effect[list].length} ${list}, past Raw Front's ${most}: the rest left out`)
    effect[list] = effect[list].slice(0, most)
    if (!effect[list].length && list !== 'emitters') delete effect[list]
  }
  writeEffect(content, name, effect)
  files.push(join(folder, `${name}.effect.jsonc`))
  return { path, effect, files, warnings: [...new Set(warnings)] }
}

// An image's file name, without .png, short enough that Raw Front's texture name for it, `<effect>_<image>`, fits
// its 64 bytes: past them, its start and a hash of the whole.
export function fitted(effect, image) {
  const room = LIMITS.textureName - effect.length - 1
  if (image.length <= room) return image
  return `${image.slice(0, room - 9)}_${createHash('sha1').update(image).digest('hex').slice(0, 8)}`
}

// Writes `effect` as `<content>/effects/<name>.effect.jsonc`. Gives its file.
export function writeEffect(content, name, effect) {
  const file = join(content, 'effects', `${name}.effect.jsonc`)
  mkdirSync(join(content, 'effects'), { recursive: true })
  writeFileSync(file, `${json(effect)}\n`)
  return file
}

// The xmodels a model element draws, converted as props: their paths as an effect names them; none for another.
function models(element, search, content, files, warnings) {
  if (!element.flags.includes('useModel') || !element.models.length) return []
  return element.models.slice(0, LIMITS.models).flatMap((model) => {
    const xmodel = model.startsWith('xmodel/') ? model : `xmodel/${model}`
    const written = writeStaticModel(xmodel, join(content, 'props', 'cod2', propName(xmodel)), search)
    if (!written || !written.isDrawn) return warnings.push(`model ${model} ${written ? 'draws nothing' : 'is missing'}, left out`), []
    files.push(...written.files)
    return [`props/cod2/${propName(xmodel)}`]
  })
}

// A Particle, OrientedParticle, Tail, Line or Emitter as emitters: one, or one for each grid its images are cut in.
export function emitter(element, { image, materialOf, run }, models, warnings) {
  const flags = new Set(element.flags)
  const spawn = new Set(element.spawnFlags)
  const isModel = models.length > 0
  const out = { kind: isModel ? 'model' : KINDS[element.type] }
  if (out.kind === 'sprite') delete out.kind
  if (isModel) out.models = models
  else if (out.kind !== 'none') {
    const textures = element.shaders.slice(0, LIMITS.textures)
    if (element.shaders.length > LIMITS.textures) warnings.push(`${element.name}: ${element.shaders.length} materials, past Raw Front's ${LIMITS.textures}`)
    const blend = textures.map(materialOf).find(Boolean)?.blend ?? 'blend'
    const suffix = blend === 'distortion' ? '_distortion' : ''
    const drawn = textures.map((shader) => image(shader, suffix)).filter(Boolean)
    if (!drawn.length) return warnings.push(`${element.type} ${element.name} draws no image, left out`), []
    if (drawn.some((d) => d.material.blend !== blend)) warnings.push(`${element.name}: its materials blend apart, all as ${BLENDS[blend]}`)
    out.textures = drawn.map((d) => d.file)
    if (blend !== 'blend') out.blend = BLENDS[blend]
    const sheet = sheetOf(element, drawn[0].material, warnings)
    if (sheet) out.sheet = sheet
    out.grids = drawn.map((d) => `${d.material.atlasCols}x${d.material.atlasRows}`)
  }
  out.count = pick(element.count, 1)
  const [delay, life] = timing(element, warnings)
  if (delay[1] > 0) out.delay_seconds = pick(delay, 1)
  if (spawn.has('evenDistribution')) out.is_delay_even = true
  out.life_seconds = pick(life, 1)

  const from = {}
  const near = (metres) => {
    const kept = metres.map((value) => Math.min(LIMITS.metres, Math.max(-LIMITS.metres, value)))
    if (kept.some((value, i) => value !== metres[i])) warnings.push(`${element.name}: starts past Raw Front's ${LIMITS.metres} m from the effect, brought in`)
    return kept
  }
  const nearPick = (range) => pick(near(range.map((inches) => inches * METRES_PER_INCH)), 1)
  if (element.origin && element.origin.some((corner) => corner.some(Boolean))) {
    const { min, max } = box(element.origin)
    from.box = { min: near(min), max: near(max) }
  }
  if (spawn.has('orgOnCylinder')) from.cylinder = { radius: nearPick(element.radius), height: nearPick(element.height) }
  else if (spawn.has('orgOnSphere')) from.sphere = { radius: nearPick(element.radius) }
  if (spawn.has('axisFromSphere')) from.is_axis_from_sphere = true
  if (Object.keys(from).length) out.from = from
  const isWorld = flags.has('absoluteVel') || spawn.has('absoluteVel')
  if (element.velocity && element.velocity.some((corner) => corner.some(Boolean))) {
    out.start_velocity = { box: box(element.velocity, isWorld), ...(isWorld && { is_world: true }) }
  }
  const velocity = velocityOf(element, ['velocityX', 'velocityY', 'velocityZ'], flags.has('useRandomVelocity'), isWorld)
  if (velocity) out.velocity = velocity
  const effectVelocity = velocityOf(element, ['velocity2X', 'velocity2Y', 'velocity2Z'], flags.has('useRandomVelocity2'), flags.has('absoluteVel2'))
  if (effectVelocity) out.effect_velocity = effectVelocity
  // CoD2's gravity pulls up, Raw Front's down.
  const [lightest, heaviest] = element.gravity
  if (heaviest || lightest) out.gravity = lightest === heaviest ? num(-lightest * METRES_PER_INCH) : { keys: [[0, num(-heaviest * METRES_PER_INCH)]], random: [[0, num((heaviest - lightest) * METRES_PER_INCH)]] }

  // A model's size is its scale; anything else's is inches from its middle.
  const unit = isModel ? 1 : WIDTH_PER_SIZE * METRES_PER_INCH
  out.size = overLife(element, 'size', flags.has('useRandomSize'), unit)
  if (element.nonUniformScale) out.height = overLife(element, 'size2', flags.has('useRandomSize2'), unit)
  if (out.kind === 'tail') out.length = overLife(element, 'length', flags.has('useRandomLength'), METRES_PER_INCH)
  if (!isModel) {
    const color = colorOverLife(element, flags.has('useRandomColors'))
    if (color !== null) out.color = color
    const alpha = overLife(element, 'alpha', flags.has('useRandomAlpha'), 1)
    if (alpha !== 1) out.alpha = alpha
  }
  if (element.rotation.some(Boolean)) out.angle = pick(element.rotation, DEGREES)
  const spin = overLife(element, 'rotationDelta', flags.has('useRandomRotationDelta'), DEGREES)
  if (spin !== 0) out.spin = spin
  if (isModel) {
    // CoD2's pitch, yaw and roll turn about its left, up and forward: Raw Front's +X, +Y and +Z.
    if (element.angle) out.orientation = turn(element.angle)
    if (element.angleDelta) out.tumble = turn(element.angleDelta)
  }
  if (flags.has('relative')) out.is_relative = true
  if (flags.has('usePhysics')) {
    out.ground = {}
    if (element.bounce[1] > 0) out.ground.bounce = pick(element.bounce, 1)
    if (flags.has('impactKills')) out.ground.is_ended = true
  }
  if (out.kind === 'beam') {
    out.end = spawn.has('org2fromTrace') ? { trace_metres: TRACE_METRES } : { box: box(element.origin2 ?? [[0, 0, 0], [0, 0, 0]]) }
  }
  const runs = []
  if (element.impactfx && (flags.has('usePhysics') || (out.kind === 'beam' && spawn.has('traceImpactFx')))) {
    const effect = run(element.impactfx)
    if (effect) runs.push({ effect, at: out.kind === 'beam' ? 'end' : 'ground' })
  }
  if (element.emitfx) {
    const effect = run(element.emitfx)
    const [least, most] = [element.density[0] - element.variance[1], element.density[1] + element.variance[1]]
    if (effect) runs.push({ effect, every_metres: pick([Math.max(least * METRES_PER_INCH, 0.1), Math.max(most * METRES_PER_INCH, 0.1)], 1) })
  }
  if (runs.length) out.runs = runs
  return bySheet(out, element, warnings)
}

// The element's delay and life in seconds, both cut to Raw Front's 60 seconds together, its life at least 0.1 s of
// them where cut, and 1 ms where not.
function timing(element, warnings) {
  const delay = element.delay.map((milliseconds) => Math.min(LIMITS.seconds - 0.1, milliseconds / 1000))
  const longest = Math.floor((LIMITS.seconds - delay[1]) * 1000) / 1000
  const life = element.life.map((milliseconds) => Math.min(longest, Math.max(1, milliseconds) / 1000))
  if (delay[1] * 1000 < element.delay[1] || life[1] * 1000 < element.life[1]) {
    warnings.push(`${element.name}: its delay and life pass Raw Front's ${LIMITS.seconds} seconds together, cut to them`)
  }
  return [delay, life]
}

// An emitter whose images are cut into different grids as one emitter for each grid, as Raw Front cuts every image
// of an emitter by its one sheet: each its share of the count, as CoD2 picks a particle's image at random.
function bySheet(out, element, warnings) {
  const grids = out.grids
  delete out.grids
  if (!grids || new Set(grids).size === 1) return [out]
  return [...new Set(grids)].map((grid) => {
    const share = grids.filter((each) => each === grid).length / grids.length
    const textures = out.textures.filter((_, i) => grids[i] === grid)
    const [columns, rows] = grid.split('x').map(Number)
    const sheet = sheetOf(element, { atlasCols: columns, atlasRows: rows }, warnings)
    const count = pick([Math.floor(element.count[0] * share), Math.ceil(element.count[1] * share)], 1)
    const { sheet: _, ...rest } = out
    return { ...rest, textures, ...(sheet && { sheet }), count }
  })
}

// A Light as a light: its colour at its start, its hue scaled until its largest part is 1, as CoD2 writes a light's
// colour unheld (opencod2's FxPrimitives.c 1111-1136), so its scale changes nothing; its range its largest size, a
// radius in inches; its intensity over its life by its alpha and its size, as a light whose radius shrinks dims,
// LIGHT_CANDELA_PER_SQUARE_METRE of its range at its peak.
export function light(element, drop, warnings) {
  const [r, g, b] = (element.curves.rgb?.[0] ?? [0, 1, 1, 1]).slice(1).map((part) => linear(Math.max(0, part ?? 1)))
  const brightest = Math.max(r, g, b) || 1
  const sizeScale = element.scales.size?.[1] ?? 1
  const size = (t) => valueAt(element.curves.size, t) * sizeScale
  const times = [...new Set([...(element.curves.size ?? []), ...(element.curves.alpha ?? [])].map(([t]) => t))].sort((a, b) => a - b)
  const largest = Math.max(...times.map(size), 1)
  const range = Math.max(0.1, round(largest * METRES_PER_INCH, 1000))
  const peak = LIGHT_CANDELA_PER_SQUARE_METRE * range * range
  const keys = times.map((t) => [num(t), round(peak * Math.max(0, valueAt(element.curves.alpha, t)) * (size(t) / largest) ** 2, 10)])
  if (element.count[1] > 1) drop('a Light\'s count past 1')
  if (element.origin && element.origin.some((corner) => corner.some(Boolean))) drop('a Light\'s origin')
  const [delay, life] = timing({ ...element, delay: [element.delay[0], element.delay[0]], life: [element.life[1], element.life[1]] }, warnings)
  return {
    color: [r, g, b].map((part) => round(part / brightest, 1000)),
    intensity: keys.length === 1 ? keys[0][1] : { keys },
    range,
    life_seconds: round(life[1], 1000),
    ...(delay[0] > 0 && { delay_seconds: round(delay[0], 1000) }),
  }
}

// A Decal as a mark: its image as the material has it, `<image>_mark.png`, as an emitter's image is premultiplied by
// the import; its width twice the size it starts at, picked as CoD2 picks it.
export function mark(element, image, warnings) {
  const drawn = element.shaders.map((shader) => image(shader, '_mark')).find(Boolean)
  if (!drawn) return null
  const scale = element.scales.size ?? [1, 1]
  const start = valueAt(element.curves.size, 0)
  const random = element.flags.includes('useRandomSize') ? valueAt(element.curves.sizeRand, 0) : 0
  const widths = [scale[0] * Math.min(start, start + random), scale[1] * Math.max(start, start + random)]
    .map((size) => Math.min(10, Math.max(0.01, size * WIDTH_PER_SIZE * METRES_PER_INCH)))
  const [delay] = timing({ ...element, delay: [element.delay[0], element.delay[0]], life: [1, 1] }, warnings)
  return { texture: drawn.file, size: pick(widths, 1), ...(delay[0] > 0 && { delay_seconds: round(delay[0], 1000) }) }
}

// An FxRunner as the effect's runs: one for each of its count, its delays spread evenly over its delay range.
export function runner(element, run, drop) {
  const effect = element.playfx && run(element.playfx)
  if (!effect) return []
  if (element.origin && element.origin.some((corner) => corner.some(Boolean))) drop('an FxRunner\'s origin')
  const count = Math.max(1, Math.round(element.count[1]))
  return Array.from({ length: Math.min(count, LIMITS.runs) }, (_, i) => {
    const delay = element.delay[0] + (element.delay[1] - element.delay[0]) * (count > 1 ? i / (count - 1) : 0)
    return delay > 0 ? { effect, delay_seconds: round(delay / 1000, 1000) } : { effect }
  })
}

// A sheet of frames of `material`'s grid, played as the element's sequence keys say (fxview's atlasFrame); null for
// a material of one frame. CoD2 counts a fixed start from 1 (opencod2's FxTemplate.c 1340-1345, FxUtil.c 855) and
// wraps one past its frames; Raw Front counts from 0 and refuses one past them.
function sheetOf(element, material, warnings) {
  if (material.atlasCols * material.atlasRows <= 1) return null
  const sequence = element.sequence
  const sheet = { columns: material.atlasCols, rows: material.atlasRows }
  if (sequence.playRateMode === 1) sheet.is_over_life = true
  else if (sequence.fps > 0) sheet.frames_per_second = round(sequence.fps, 1000)
  if (sequence.startMode === 1) sheet.start = 'random'
  else if (sequence.startMode === 2) sheet.start = 'in_order'
  else {
    const frames = sheet.columns * sheet.rows
    const counted = Math.round(sequence.fixedFrame) - 1
    const start = ((counted % frames) + frames) % frames
    if (start !== counted) warnings.push(`${element.name}: starts on frame ${counted + 1} of its ${frames}, wrapped to ${start + 1}`)
    if (start > 0) sheet.start = start
  }
  if (sequence.loopMode === 1 && sequence.loopTimes > 0) sheet.loop_count = Math.min(255, Math.round(sequence.loopTimes))
  return sheet
}

// A value over the life of curve `key`: a number, a pair, or keys with a random curve (its `<key>Rand` when
// `useRandom`) and a scale, each times `unit`.
export function overLife(element, key, useRandom, unit) {
  return lifeValue(element.curves[key] ?? [[0, 0]], useRandom ? element.curves[`${key}Rand`] : null, element.scales[key] ?? [1, 1], unit)
}

// Raw Front takes a scale within ±100, CoD2 any (a velocity's 440): the larger end of the scale is multiplied into
// the keys, leaving a scale from -1 to 1, or none when its two ends are one.
function lifeValue(curve, randomCurve, [low, high], unit) {
  const most = Math.abs(low) > Math.abs(high) ? low : high
  const scale = most === 0 ? [1, 1] : [low / most, high / most]
  const keys = trimmed(curve).map(([t, value]) => [num(t), num(value * unit * most)])
  const random = randomCurve && trimmed(randomCurve).map(([t, value]) => [num(t), num(value * unit * most)])
  const isScaled = scale[0] !== 1 || scale[1] !== 1
  const hasRandom = random && random.some(([, value]) => value !== 0)
  const isConstant = keys.every(([, value]) => value === keys[0][1])
  if (!hasRandom && isConstant && keys[0][1] === 0) return 0
  if (!hasRandom && !isScaled) {
    if (isConstant) return keys[0][1]
    if (keys.length === 2 && keys[0][0] === 0 && keys[1][0] === 1) return [keys[0][1], keys[1][1]]
  }
  return { keys, ...(hasRandom && { random }), ...(isScaled && { scale: pick(scale, 1) }) }
}

// The element's colour over its life, linear, its random part when `useRandom`; null for white its whole life.
function colorOverLife(element, useRandom) {
  const curve = trimmed(element.curves.rgb ?? [[0, 1, 1, 1]])
  const at = (c, t) => [1, 2, 3].map((i) => valueAt(c.map((row) => [row[0], row[i] ?? 1]), t))
  const keys = curve.map((row) => [num(row[0]), ...scaledColor(element, row.slice(1, 4)).map((part) => num(linear(part)))])
  const randomCurve = useRandom && element.curves.rgbRand && trimmed(element.curves.rgbRand)
  // CoD2 picks a colour between the colour and its random end, both sRGB: Raw Front's random part is the linear
  // light of that end less the colour's.
  const random = randomCurve && randomCurve.map((row) => {
    const base = at(curve, row[0])
    const end = base.map((part, i) => part + (row[i + 1] ?? 0))
    return [num(row[0]), ...scaledColor(element, end).map((part, i) => num(linear(part) - linear(scaledColor(element, base)[i])))]
  })
  const hasRandom = random && random.some((row) => row.slice(1).some(Boolean))
  if (!hasRandom) {
    if (keys.every((row) => row.slice(1).every((part, i) => part === keys[0][i + 1]))) return keys[0].slice(1).every((part) => part === 1) ? null : keys[0].slice(1)
    if (keys.length === 2 && keys[0][0] === 0 && keys[1][0] === 1) return [keys[0].slice(1), keys[1].slice(1)]
  }
  return { keys, ...(hasRandom && { random }) }
}

// An sRGB colour times the element's colour scale, the middle of its range, each part held from 0 to 1, as CoD2
// writes it into a byte (opencod2's FxPrimitives.c 1263-1272).
function scaledColor(element, color) {
  const [low, high] = element.scales.rgb ?? [1, 1]
  return color.map((part) => Math.min(1, Math.max(0, (part ?? 1) * ((low + high) / 2))))
}

// A velocity's three curves `keys` (CoD2's x forward, y left, z up) as Raw Front's x, y and z: along the particle's
// axes CoD2's (y, z, x), along the world's (x, z, -y); null when all three are 0 throughout.
function velocityOf(element, [x, y, z], useRandom, isWorld) {
  const axis = (key, sign) => {
    const curve = (element.curves[key] ?? [[0, 0]]).map(([t, value]) => [t, value * sign])
    const random = useRandom && element.curves[`${key}Rand`]?.map(([t, value]) => [t, value * sign])
    return lifeValue(curve, random, element.scales[key] ?? [1, 1], METRES_PER_INCH)
  }
  const out = isWorld ? { x: axis(x, 1), y: axis(z, 1), z: axis(y, -1) } : { x: axis(y, 1), y: axis(z, 1), z: axis(x, 1) }
  if (Object.values(out).every((value) => value === 0)) return null
  return { ...out, ...(isWorld && { is_world: true }) }
}

// CoD2's box [min, max] in inches, along an effect's axes (or the world's when `isWorld`), as Raw Front's in metres.
function box([min, max], isWorld = false) {
  const turn = isWorld ? ([x, y, z]) => [x, z, -y] : ([x, y, z]) => [y, z, x]
  const [a, b] = [turn(min), turn(max)]
  return { min: a.map((v, i) => num(Math.min(v, b[i]) * METRES_PER_INCH)), max: a.map((v, i) => num(Math.max(v, b[i]) * METRES_PER_INCH)) }
}

// CoD2's angle box [min, max] in degrees (pitch, yaw, roll) as radians about Raw Front's x, y and z.
const turn = ([min, max]) => ({ min: min.map((v) => num(v * DEGREES)), max: max.map((v) => num(v * DEGREES)) })

// A range [low, high] times `unit` as a pick: a number when the two are one.
function pick([low, high], unit) {
  const [a, b] = [num(low * unit), num(high * unit)]
  return a === b ? a : [Math.min(a, b), Math.max(a, b)]
}

// A curve with at most Raw Front's keys: past them, every other key is left out until it fits, the last kept.
function trimmed(curve) {
  let keys = curve
  while (keys.length > LIMITS.keys) keys = keys.filter((_, i) => i % 2 === 0 || i === keys.length - 1)
  return keys
}

// A scalar curve's value at `t`, linear between its keys and held past them; 1 for no curve.
function valueAt(curve, t) {
  if (!curve?.length) return 1
  if (t <= curve[0][0]) return curve[0][1]
  for (let i = 1; i < curve.length; i++) {
    if (t <= curve[i][0]) {
      const [a, b] = [curve[i - 1], curve[i]]
      return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0])
    }
  }
  return curve[curve.length - 1][1]
}

// `value` to 5 significant digits.
const num = (value) => Number(value.toPrecision(5)) || 0

// `value` as JSON, a list of numbers or strings, or of such lists, on one line.
export function json(value, indent = '') {
  const isFlat = (item) => typeof item !== 'object' || item === null
  if (Array.isArray(value) && value.every((item) => isFlat(item) || (Array.isArray(item) && item.every(isFlat)))) return JSON.stringify(value).replace(/,/g, ', ')
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const inner = `${indent}  `
  const entries = Array.isArray(value) ? value.map((item) => `${inner}${json(item, inner)}`) : Object.entries(value).map(([key, item]) => `${inner}${JSON.stringify(key)}: ${json(item, inner)}`)
  return entries.length ? `${Array.isArray(value) ? '[' : '{'}\n${entries.join(',\n')}\n${indent}${Array.isArray(value) ? ']' : '}'}` : Array.isArray(value) ? '[]' : '{}'
}

// An sRGB channel from 0 to 1 as linear light; past 1 it goes on along the same curve.
const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
