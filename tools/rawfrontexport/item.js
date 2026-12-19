// A CoD2 weapon file's keys as a Raw Front item file's (`concepts/item-files/`), by IN-106's weapon key table. Times
// stay seconds and angles degrees; distances go from inches to metres.
import { METRES_PER_INCH } from './axes.js'
import { round, toMillimetre, toThousandth } from './numbers.js'

// CoD2 traces a bullet this far: 8192 inches (g_weapon_mp.c Bullet_Fire).
const RANGE = toMillimetre(8192 * METRES_PER_INCH)
// CoD2 spins a thrown grenade 720° a second about its pitch, ± 45° (g_missile_mp.c 288-290).
const GRENADE_SPINS_PER_SECOND = 2
// Metres of wood a bullet goes through, by the weapon file's rifleBullet and armorPiercing, as stock's rifles do.
const PENETRATION = { pistol: 0.2, rifle: 0.4, armorPiercing: 0.8 }
// Raw Front's body parts by CoD2's hit locations; the left side's are the right's.
const LOCATIONS = {
  head: 'locHead',
  neck: 'locNeck',
  chest: 'locTorsoUpper',
  stomach: 'locTorsoLower',
  upper_arm: 'locRightArmUpper',
  lower_arm: 'locRightArmLower',
  hand: 'locRightHand',
  upper_leg: 'locRightLegUpper',
  lower_leg: 'locRightLegLower',
  foot: 'locRightFoot',
}

// A CoD2 weapon with no clip is a melee weapon in Raw Front, which fires by meleeing.
export const isMelee = (file) => +file.clipSize === 0
// One that aims down its sights.
export const aims = (file) => !isMelee(file) && file.aimDownSight === '1'
// The weapon file's weaponType, in lower case: a file without one fires bullets, as CoD2 reads it.
const typeOf = (file) => (file.weaponType ?? 'bullet').toLowerCase()
// A grenade thrown from the off hand, CoD2's frag and smoke grenades, is a Raw Front throwable.
export const isThrowable = (file) => typeOf(file) === 'grenade' && OFF_HAND.includes((file.offhandClass ?? '').toLowerCase())
const OFF_HAND = ['frag grenade', 'smoke grenade']
// A weapon that fires a grenade, as nL's launcher_mp, or a rocket fires a Raw Front projectile.
export const firesProjectile = (file) => typeOf(file) === 'projectile' || (typeOf(file) === 'grenade' && !isThrowable(file))
// A turret (`weaponClass` turret, as nL's 30cal_stand_mp), which a map or a script places.
export const isTurret = (file) => file.weaponClass === 'turret'
// Why the weapon file `file` makes no Raw Front weapon, or null: a turret with no `model`, the xmodel a script places
// it as, which its file does not name; binoculars, which Raw Front 0.17 has none of.
export function whyLeftOut(file, model) {
  if (isTurret(file) && !model) return 'a turret converts only with its "model" in convert.jsonc, the xmodel a script places it as'
  if (!['bullet', 'grenade', 'projectile'].includes(typeOf(file))) return `weaponType ${file.weaponType} does not convert: Raw Front 0.17 has none`
  return null
}

// The item file of the weapon file `file`, its model `model`, with `sounds` and `ownSounds` by animation,
// `soundRange` in metres or null, the paths of its `effects` (`{ muzzle, ownMuzzle, shell }`, each optional) and, for a
// throwable or a weapon firing a projectile, the paths of its `projectile`'s files (projectileOf's). Gives the item and
// the warnings: each key of `file` it drops, and a hit location whose sides differ.
export function itemOf(file, { model, hipOffset, sounds, ownSounds, soundRange, effects = {}, projectile = {} }) {
  const read = new Set()
  const number = (key) => {
    read.add(key)
    return toThousandth(+file[key] || 0)
  }
  const flag = (key) => number(key) === 1
  const pair = (min, max) => [number(min), number(max)]
  const warnings = []
  const item = { title: file.displayName, model }
  // Only a weapon whyLeftOut takes comes here.
  read.add('displayName').add('weaponType').add('weaponClass')

  if (isThrowable(file)) return throwableOf(file, item, { number, flag, read, sounds, ownSounds, projectile })
  if (isTurret(file)) return turretOf(file, item, { number, flag, read, sounds, ownSounds, effects, name: model.split('/').pop() })
  const melee = { melee_damage: Math.max(1, number('meleeDamage')), melee_seconds: number('meleeTime'), melee_delay_seconds: number('meleeDelay') }
  if (isMelee(file)) {
    Object.assign(item, { magazine_round_count: 0 }, melee)
  } else {
    item.damage = number('damage')
    const minDamage = number('minDamage')
    if (minDamage !== item.damage && number('minDamageRange') > 0) {
      item.falloff = { from: metres(number('maxDamageRange')), to: metres(number('minDamageRange')), damage: minDamage }
    }
    const scales = {}
    for (const [part, key] of Object.entries(LOCATIONS)) {
      const left = key.replace('Right', 'Left')
      if (left !== key && number(left) !== number(key)) warnings.push(`${key} ${number(key)} and ${left} ${number(left)} differ: Raw Front's sides are one, the right's taken`)
      if (number(key) !== 1) scales[part] = number(key)
    }
    // Raw Front has one head, so locHead is taken and locHelmet left out; nothing is hit at locNone or locGun.
    read.add('locHelmet').add('locNone').add('locGun')
    if (Object.keys(scales).length) item.location_damage_scales = scales
    item.fire_interval_seconds = number('fireTime')
    if (number('fireDelay')) item.fire_delay_seconds = number('fireDelay')
    item.is_automatic = !flag('semiAuto')
    if (number('shotCount') > 1) item.pellet_count = number('shotCount')
    item.range = RANGE
    if (firesProjectile(file)) {
      // A projectile is one pellet.
      delete item.pellet_count
      item.projectile = projectileOf(file, { number, flag, read, ...projectile })
    }
    item.penetration_depth = flag('armorPiercing') ? PENETRATION.armorPiercing : flag('rifleBullet') ? PENETRATION.rifle : PENETRATION.pistol
    // Raw Front refuses a cone at rest wider than the most; CoD2 takes it, as model_1887_mp's 5 against 4.
    const cone = (min, max) => {
      const [atRest, most] = pair(min, max)
      if (atRest <= most) return [atRest, most]
      warnings.push(`${min} ${atRest} is above ${max} ${most}: both ${most}`)
      return [most, most]
    }
    item.spread = {
      standing: cone('hipSpreadStandMin', 'hipSpreadMax'),
      crouched: cone('hipSpreadDuckedMin', 'hipSpreadDuckedMax'),
      prone: cone('hipSpreadProneMin', 'hipSpreadProneMax'),
      per_shot: number('hipSpreadFireAdd'),
      moving: number('hipSpreadMoveAdd'),
      turning: number('hipSpreadTurnAdd'),
      decay: number('hipSpreadDecayRate'),
      crouched_decay_scale: number('hipSpreadDuckedDecay'),
      prone_decay_scale: number('hipSpreadProneDecay'),
    }
    item.view_kick = viewKick('hip', pair, number)
    item.gun_kick = gunKick('hip', pair, number)
    item.max_gun_kick = { up: number('gunMaxPitch'), left: number('gunMaxYaw') }
    item.magazine_round_count = number('clipSize')
    item.reserve_round_count = flag('clipOnly') || flag('cliponly') ? 0 : number('startAmmo')
    Object.assign(item, reload(number, flag))
    // A bolt only a bolt action works; CoD2 reads these keys of no other weapon.
    read.add('rechamberTime').add('rechamberBoltTime').add('rechamberWhileAds')
    if (flag('boltAction')) {
      item.rechamber_seconds = number('rechamberTime')
      if (number('rechamberBoltTime')) item.rechamber_shell_seconds = number('rechamberBoltTime')
      if (aims(file) && !flag('rechamberWhileAds')) item.can_rechamber_aimed = false
    }
    // Its reload animations turn it as CoD2 does.
    item.is_turned_while_reloading = false
    if (aims(file)) {
      item.aim_fov = number('adsZoomFov')
      // CoD2 draws the viewmodel at the view's field of view, cg_fov at the hip, as Raw Front's default gun_fov, 80.
      item.aim_gun_fov = item.aim_fov
      item.sights_up_seconds = number('adsTransInTime')
      item.sights_down_seconds = number('adsTransOutTime')
      item.aim_spread = number('adsSpread')
      item.aim_view_kick = viewKick('ads', pair, number)
      item.aim_gun_kick = gunKick('ads', pair, number)
      item.aim_view_bob_scale = number('adsViewBobMult')
      item.aim_weapon_bob_scale = number('adsBobFactor')
      item.aim_sway = sway('adsSway', number)
      item.aim_wander = { amount: toThousandth(number('adsIdleAmount') / 100), speed_scale: number('adsIdleSpeed') }
      if (flag('adsFire')) item.can_fire_from_hip = false
    }
    read.add('aimDownSight')
    if (hipOffset) item.hip_offset = hipOffset
    Object.assign(item, melee)
    if (soundRange !== null) item.sound_range = soundRange
    if (effects.muzzle) item.muzzle_effect = effects.muzzle
    if (effects.ownMuzzle && effects.ownMuzzle !== effects.muzzle) item.own_muzzle_effect = effects.ownMuzzle
    if (effects.shell) item.shell_effect = effects.shell
  }
  item.lower_seconds = number('dropTime')
  item.raise_seconds = number('raiseTime')
  // CoD2 has no time to bring a weapon up after a sprint, as it has no sprint: its time to raise it.
  item.sprint_raise_seconds = item.raise_seconds
  if (number('quickDropTime')) item.throw_lower_seconds = number('quickDropTime')
  if (number('quickRaiseTime')) item.throw_raise_seconds = number('quickRaiseTime')
  item.move_speed_scale = number('moveSpeedScale') || 1
  item.sway = sway('sway', number)
  item.wander = {
    amount: toThousandth(number('hipIdleAmount') / 100),
    speed_scale: number('hipIdleSpeed'),
    crouch_scale: number('idleCrouchFactor'),
    prone_scale: number('idleProneFactor'),
  }
  if (Object.keys(sounds).length) item.sounds = sounds
  if (Object.keys(ownSounds).length) item.own_sounds = ownSounds
  return { item, warnings: [...warnings, ...droppedWarning(file, read)] }
}

// The warning naming each key of `file` not `read` that holds something, if any.
function droppedWarning(file, read) {
  const used = /(Anim|Sound|SoundPlayer|Model|Icon|Effect)$|^noteTrackSound|^(segmentedReload|noPartialReload|reload\w*)$/
  const dropped = Object.entries(file).filter(([key, value]) => !read.has(key) && !used.test(key) && value.trim() !== '' && value.trim() !== '0')
  return dropped.length ? [`dropped ${dropped.map(([key, value]) => `${key} ${value.trim()}`).join(', ')}`] : []
}

// A grenade thrown from the off hand as a throwable (`concepts/item-files/throwables.md`): on G as a frag, on Q as a
// smoke grenade; raised over holdFireTime, its pin, and thrown every fireTime, leaving the hand fireDelay in. Its
// projectile bursts as projectileOf says; anything more it does where it lands is the mod's.
function throwableOf(file, item, { number, flag, read, sounds, ownSounds, projectile }) {
  item.equipment_key = file.offhandClass.toLowerCase() === 'smoke grenade' ? 'tactical' : 'lethal'
  if (flag('cookOffHold')) item.can_cook = true
  item.magazine_round_count = Math.max(1, number('clipSize'), number('maxAmmo'))
  item.raise_seconds = number('holdFireTime')
  item.fire_interval_seconds = number('fireTime')
  if (number('fireDelay')) item.fire_delay_seconds = number('fireDelay')
  item.range = RANGE
  item.projectile = projectileOf(file, { number, flag, read, ...projectile })
  item.sway = sway('sway', number)
  item.wander = {
    amount: toThousandth(number('hipIdleAmount') / 100),
    speed_scale: number('hipIdleSpeed'),
    crouch_scale: number('idleCrouchFactor'),
    prone_scale: number('idleProneFactor'),
  }
  if (Object.keys(sounds).length) item.sounds = sounds
  if (Object.keys(ownSounds).length) item.own_sounds = ownSounds
  // CoD2's off hand raises nothing, and fires no bullet: its gun keys say nothing of a throw.
  for (const key of ['clipSize', 'maxAmmo', 'startAmmo', 'offhandClass', 'raiseTime', 'dropTime', 'quickRaiseTime', 'quickDropTime', 'damage', 'minDamage', 'aimDownSight']) read.add(key)
  return { item, warnings: droppedWarning(file, read) }
}

// A turret as the item its gunner holds out of sight while the mod's model of it on the map turns with them
// (`entity:turn_with`, `p:hide_item`): Raw Front 0.17 has no turret. It fires as CoD2's turret fires (g_misc_mp.c
// Fire_Lead): a bullet from the gunner's eye every fireTime, in a cone of playerSpread wherever they stand, with no
// kick, ammo or reload. Its leftArc, rightArc, topArc, bottomArc and playerPositionDist are the mod's, for
// `p:limit_view` and where it stands the gunner; its loopFireSound plays while it fires and its stopFireSound as it stops.
function turretOf(file, item, { number, flag, read, sounds, ownSounds, effects, name }) {
  // nL's 30cal_stand_mp names none: CoD2 shows a turret's name nowhere.
  item.title ||= name
  item.damage = number('damage')
  const minDamage = number('minDamage')
  if (minDamage !== item.damage && number('minDamageRange') > 0) {
    item.falloff = { from: metres(number('maxDamageRange')), to: metres(number('minDamageRange')), damage: minDamage }
  }
  item.fire_interval_seconds = number('fireTime')
  item.is_automatic = true
  item.range = RANGE
  item.penetration_depth = flag('armorPiercing') ? PENETRATION.armorPiercing : flag('rifleBullet') ? PENETRATION.rifle : PENETRATION.pistol
  const cone = [number('playerSpread'), number('playerSpread')]
  item.spread = { standing: cone, crouched: cone, prone: cone, per_shot: 0, moving: 0, turning: 0, decay: 0, crouched_decay_scale: 1, prone_decay_scale: 1 }
  item.view_kick = { up: [0, 0], left: [0, 0], center_speed: 0 }
  item.gun_kick = { up: [0, 0], left: [0, 0], acceleration: 0, max_speed: 0, speed_decay: 0, static_decay: 0 }
  item.max_gun_kick = { up: 0, left: 0 }
  // The most rounds Raw Front takes: a turret never runs dry.
  item.magazine_round_count = 999
  item.reserve_round_count = 0
  item.reload_seconds = 0
  // A turret's gunner fires; Raw Front's every weapon but a throwable melees, so it melees for the least.
  Object.assign(item, { melee_damage: 1, melee_seconds: 0, melee_delay_seconds: 0 })
  item.lower_seconds = 0
  item.raise_seconds = 0
  item.sprint_raise_seconds = 0
  if (effects.muzzle) item.muzzle_effect = effects.muzzle
  if (effects.ownMuzzle && effects.ownMuzzle !== effects.muzzle) item.own_muzzle_effect = effects.ownMuzzle
  if (Object.keys(sounds).length) item.sounds = sounds
  if (Object.keys(ownSounds).length) item.own_sounds = ownSounds
  for (const key of ['leftArc', 'rightArc', 'topArc', 'bottomArc', 'playerPositionDist', 'playerDamage', 'minPlayerDamage']) read.add(key)
  return { item, warnings: droppedWarning(file, read) }
}

// The projectile of a throwable or of a weapon firing one (`concepts/item-files/projectiles.md`): CoD2's grenade
// falls, spinning, and a rocket flies straight; one of projImpactExplode bursts as it touches anything, another
// bounces off, keeping the mean of its default parallel and perpendicular bounce, until its fuse burns. One of
// projExplosionType none bursts only once it rests on the ground (g_missile_mp.c 157-160), which Raw Front 0.17
// cannot wait for, so it bounces, whatever its projImpactExplode, and bursts by its fuse or the mod. It bursts
// with radius damage whenever its explosionRadius is over 0, as G_ExplodeMissile does. A direct hit's damage is the
// mod's. `model`, `trail_effect`, `touch_sound` and `burst_effect` are the paths of its files, each optional but
// `model`.
export function projectileOf(file, { number, flag, read, model, trail_effect, touch_sound, burst_effect }) {
  const out = { model, speed: Math.min(300, metres(number('projectileSpeed'))) }
  if (number('projectileSpeedUp')) out.upward_speed = Math.min(300, metres(number('projectileSpeedUp')))
  if (typeOf(file) === 'grenade') {
    out.gravity_scale = 1
    out.spins_per_second = GRENADE_SPINS_PER_SECOND
  }
  const wobble = ['destabilizeDistance', 'destabilizationAngleMax', 'destabilizationBaseTime', 'destabilizationTimeReductionRatio'].map(number)
  if (wobble[1] > 0 && wobble[2] > 0) {
    // CoD2 makes a ratio of 0 or less a million (bg_weapons_load_obj.c 408-409), each next turn far later: Raw Front's most, 10.
    out.wobble = { from_distance: metres(wobble[0]), max_degrees: Math.min(44.9, wobble[1]), interval_seconds: wobble[2], interval_scale: wobble[3] > 0 ? Math.min(10, wobble[3]) : 10 }
  }
  if (trail_effect) out.trail_effect = trail_effect
  if (flag('projImpactExplode') && (file.projExplosionType ?? '').toLowerCase() !== 'none') out.touch = 'end'
  else {
    out.touch = 'bounce'
    const [parallel, perpendicular] = [['parallelDefaultBounce', 0.5], ['perpendicularDefaultBounce', 0.25]].map(([key, cod]) => (key in file ? number(key) : cod))
    out.bounce_speed_scale = toThousandth((parallel + perpendicular) / 2)
    if (touch_sound) out.touch_sound = touch_sound
  }
  // CoD2's projectiles bounce off by surface: Raw Front's by one scale, the default's.
  for (const key of Object.keys(file).filter((key) => /^(parallel|perpendicular)\w+Bounce$/.test(key))) read.add(key)
  if (number('fuseTime') > 0) out.fuse_seconds = Math.min(30, number('fuseTime'))
  if (number('explosionRadius') > 0) {
    out.explosion = { radius: Math.min(50, metres(number('explosionRadius'))), damage: number('explosionInnerDamage'), min_damage: number('explosionOuterDamage') }
  }
  read.add('projExplosionType').add('projExplosionEffect').add('projTrailEffect').add('projectileDLight').add('projectileRed').add('projectileGreen').add('projectileBlue')
  if (burst_effect) out.burst_effect = burst_effect
  return out
}

const metres = (inches) => toMillimetre(inches * METRES_PER_INCH)

// How the reload goes (IN-106's G-2): in steps for a segmentedReload, as a shotgun's; else in one, its rounds going in
// at reloadAddTime when that comes before its end.
function reload(number, flag) {
  const out = { reload_seconds: number('reloadTime') }
  const roundsIn = number('reloadAddTime')
  if (flag('segmentedReload')) {
    out.reload_round_count = number('reloadAmmoAdd')
    if (roundsIn > 0 && roundsIn < out.reload_seconds) out.rounds_in_seconds = roundsIn
    if (number('reloadStartTime')) {
      out.reload_start = { seconds: number('reloadStartTime'), round_count: number('reloadStartAdd'), rounds_in_seconds: number('reloadStartAddTime') }
    }
    if (number('reloadEndTime')) out.reload_end_seconds = number('reloadEndTime')
  } else {
    const empty = number('reloadEmptyTime')
    if (empty && empty !== out.reload_seconds) out.reload_empty_seconds = empty
    if (roundsIn > 0 && roundsIn < Math.max(out.reload_seconds, empty)) out.rounds_in_seconds = roundsIn
  }
  if (flag('noPartialReload')) out.can_reload_before_empty = false
  return out
}

// The view's kick, `hip` or `ads`: degrees a second up and left, and how fast it comes back.
function viewKick(stance, pair, number) {
  return {
    up: pair(`${stance}ViewKickPitchMin`, `${stance}ViewKickPitchMax`),
    left: pair(`${stance}ViewKickYawMin`, `${stance}ViewKickYawMax`),
    center_speed: number(`${stance}ViewKickCenterSpeed`),
  }
}

// The gun's kick, `hip` or `ads`: CoD2's gun pitch turned to up, so a pitch of 30 is 30 degrees a second down.
function gunKick(stance, pair, number) {
  const [pitchMin, pitchMax] = pair(`${stance}GunKickPitchMin`, `${stance}GunKickPitchMax`)
  return {
    up: [-pitchMin, -pitchMax].sort((a, b) => a - b),
    left: pair(`${stance}GunKickYawMin`, `${stance}GunKickYawMax`),
    acceleration: number(`${stance}GunKickAccel`),
    max_speed: number(`${stance}GunKickSpeedMax`),
    speed_decay: number(`${stance}GunKickSpeedDecay`),
    static_decay: number(`${stance}GunKickStaticDecay`),
  }
}

// The sway as the view turns, by the keys starting `prefix` (sway or adsSway): CoD2 sways up to swayMaxAngle degrees,
// reached turning 60 times that a second, scaled by each axis' scale.
function sway(prefix, number) {
  const most = number(`${prefix}MaxAngle`)
  return {
    max_turn_speed: toThousandth(most * 60),
    ease: number(`${prefix}LerpSpeed`),
    pitch: toThousandth(number(`${prefix}PitchScale`) * most),
    yaw: toThousandth(number(`${prefix}YawScale`) * most),
    up: round(number(`${prefix}HorizScale`) * most * METRES_PER_INCH, 10000),
    side: round(number(`${prefix}VertScale`) * most * METRES_PER_INCH, 10000),
  }
}
