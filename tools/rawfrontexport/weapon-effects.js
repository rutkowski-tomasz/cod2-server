// A CoD2 weapon file's effects and its projectile's files as its Raw Front item names them: the muzzle flash and the
// shell, each an effect converted once a run (effect.js); a throwable's or a launcher's projectile model as a prop,
// its bounces' sounds, and two effects of its own, `effects/<weapon>_trail` riding it in flight and
// `effects/<weapon>_burst` where it bursts.
import { join } from 'node:path'
import { readSoundAliases } from '../mapview/sound-aliases.js'
import { convertEffectOnce, writeEffect, LIGHT_CANDELA_PER_SQUARE_METRE } from './effect.js'
import { convertSoundOnce } from './sound.js'
import { writeStaticModel, propName } from './model.js'
import { isThrowable, firesProjectile } from './item.js'
import { METRES_PER_INCH } from './axes.js'
import { round, toMillimetre } from './numbers.js'

// Raw Front's surfaces (`assets::Surface`): a bounce plays `<touch_sound>_<surface>`, else `<touch_sound>_default`.
const SURFACES = ['default', 'asphalt', 'bark', 'brick', 'carpet', 'ceramic', 'cloth', 'concrete', 'dirt', 'flesh', 'foliage', 'glass', 'grass',
  'gravel', 'ice', 'metal', 'mud', 'paper', 'plaster', 'plastic', 'rock', 'sand', 'snow', 'water', 'wood']
// The light a rocket casts lives as long as Raw Front lets a projectile fly.
const LONGEST_FLIGHT_SECONDS = 30

// The weapon `name`'s effects and its projectile's files, of weapon file `file`: `effects` for itemOf's `effects`,
// `projectile` for its `projectile`, the files written and the warnings; `{ why }` for a projectile whose model is
// missing. `run` keeps the effects and sounds converted (`{ effects, sounds }`), shared by the weapons of a run.
export function convertWeaponEffects(file, name, { search, content, run }) {
  const files = []
  const warnings = []
  const aliases = readSoundAliases(search)
  const effect = (fx) => {
    if (!fx) return null
    const converted = convertEffectOnce(fx, search, content, run.effects)
    if (converted.isNew && converted.why) warnings.push(converted.why)
    if (converted.isNew && !converted.why) {
      files.push(...converted.files)
      warnings.push(...converted.warnings.map((warning) => `${converted.path}: ${warning}`))
    }
    return converted.why ? null : converted
  }
  const sound = (alias) => {
    if (!alias || !aliases.has(alias.toLowerCase())) return null
    const isNew = !run.sounds.has(alias)
    const converted = convertSoundOnce(alias, aliases, search, content, run.sounds)
    if (isNew && converted.why) warnings.push(converted.why)
    if (isNew && !converted.why) files.push(...converted.files)
    return converted.why ? null : converted
  }
  const effects = {}
  if (!isThrowable(file)) {
    effects.muzzle = effect(file.worldFlashEffect)?.path
    effects.ownMuzzle = effect(file.viewFlashEffect)?.path
    effects.shell = effect(file.shellEjectEffect)?.path
  }
  if (!isThrowable(file) && !firesProjectile(file)) return { effects, projectile: {}, files, warnings }

  const xmodel = /^xmodel\//i.test(file.projectileModel ?? '') ? file.projectileModel : `xmodel/${file.projectileModel}`
  const prop = propName(xmodel)
  const written = file.projectileModel && writeStaticModel(xmodel, join(content, 'props', 'cod2', prop), search)
  if (!written?.isDrawn) return { why: `its projectileModel ${file.projectileModel || 'is not named'}${written ? ' draws nothing' : ' is missing'}` }
  files.push(...written.files)
  const projectile = { model: `props/cod2/${prop}` }
  const bounces = SURFACES.map((surface) => sound(`grenade_bounce_${surface}`))
  if (bounces[0]) projectile.touch_sound = 'sounds/grenade_bounce'
  const trail = trailEffect(file, effect(file.projTrailEffect), sound(file.projectileSound))
  if (trail) {
    files.push(writeEffect(content, `${name}_trail`, trail))
    projectile.trail_effect = `effects/${name}_trail`
  }
  const burst = burstEffect(file, { search, effect, sound })
  if (burst) {
    files.push(writeEffect(content, `${name}_burst`, burst))
    projectile.burst_effect = `effects/${name}_burst`
  }
  return { effects, projectile, files, warnings }
}

// The effect riding a projectile in flight: its projTrailEffect copied in, its emitters, lights and marks riding as
// that effect's do and its runs playing where they start, left behind; the light of projectileDLight inches in its
// projectile colour; and its projectileSound looping. Null for none of them.
export function trailEffect(file, trail, flying) {
  const out = trail ? structuredClone(trail.effect) : { emitters: [] }
  const reach = +file.projectileDLight || 0
  if (reach > 0) {
    const range = round(reach * METRES_PER_INCH, 1000)
    const color = ['projectileRed', 'projectileGreen', 'projectileBlue'].map((key) => round(+file[key] || 0, 1000))
    const light = { color, intensity: round(LIGHT_CANDELA_PER_SQUARE_METRE * range * range, 10), range, life_seconds: LONGEST_FLIGHT_SECONDS }
    out.lights = [...(out.lights ?? []), light].slice(0, 4)
  }
  if (flying) out.sounds = [effectSound(flying, { is_looping: true })]
  return out.emitters.length || out.lights || out.sounds ? out : null
}

// The effect of a projectile's burst: as CoD2's G_ExplodeMissile, a grenade's or a rocket's surface effect and sound
// for the default surface (fx/iw_impacts.csv's `<type>_explode,default` row, the `<type>_explode_default` alias),
// then the weapon's projExplosionEffect and projExplosionSound; a projExplosionType of none bursts with only the
// weapon's own. Null for none of them.
export function burstEffect(file, { search, effect, sound }) {
  const type = (file.projExplosionType ?? 'grenade').toLowerCase()
  const isSurfaced = type === 'grenade' || type === 'rocket'
  const surfaceFx = isSurfaced ? impactRow(search, `${type}_explode`, 'default') : null
  const runs = [effect(surfaceFx), effect(file.projExplosionEffect)].filter(Boolean).map((converted) => ({ effect: converted.path }))
  const sounds = [isSurfaced && sound(`${type}_explode_default`), sound(file.projExplosionSound)].filter(Boolean).map((converted) => effectSound(converted))
  if (!runs.length && !sounds.length) return null
  return { emitters: [], ...(runs.length && { runs }), ...(sounds.length && { sounds }) }
}

// The effect of fx/iw_impacts.csv's row of impact `type` on `surface`, its cells in any case, or null.
// The tables of fx/maps/<map>/ are left out: a weapon bursts in one effect on every map.
function impactRow(search, type, surface) {
  const text = search.read('fx/iw_impacts.csv')?.toString('utf8') ?? ''
  const row = text.split(/\r?\n/).map((line) => line.split(',').map((cell) => cell.trim()))
    .find(([rowType, rowSurface]) => rowType?.toLowerCase() === type && rowSurface?.toLowerCase() === surface)
  return row?.[2] || null
}

// An effect's sound of converted alias `converted` (sound.js'), heard to its dist_max, in the weapons' part of the mix.
function effectSound(converted, extra = {}) {
  const range = Math.max(1, Math.min(1000, toMillimetre(converted.distanceMax * METRES_PER_INCH)))
  return { sound: converted.path, ...(converted.delaySeconds > 0 && { delay_seconds: round(converted.delaySeconds, 1000) }), ...extra, range, category: 'weapons' }
}
