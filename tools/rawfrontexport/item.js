// A CoD2 weapon file's keys as a Raw Front item file's (`concepts/item-files/`), by IN-106's weapon key table. Times
// stay seconds and angles degrees; distances go from inches to metres.
import { METRES_PER_INCH } from './axes.js'
import { round, toMillimetre, toThousandth } from './numbers.js'

// CoD2 traces a bullet this far: 8192 inches (g_weapon_mp.c Bullet_Fire).
const RANGE = toMillimetre(8192 * METRES_PER_INCH)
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
// Why the weapon file `file` makes no Raw Front weapon yet, or null: only a bullet weapon (a file without a weaponType
// fires bullets, as CoD2 reads it) or a melee one converts, as a grenade's and a rocket's flight are Section 2's; and a
// turret (`weaponClass` turret, as nL's mg42_bipod_stand_mp) is placed in the map, not carried.
export function whyLeftOut(file) {
  const type = file.weaponType ?? 'bullet'
  if (type.toLowerCase() !== 'bullet') return `weaponType ${type} does not convert yet`
  if (file.weaponClass === 'turret') return 'a turret does not convert'
  return null
}

// The item file of the weapon file `file`, its model `model`, with `sounds` and `ownSounds` by animation and
// `soundRange` in metres or null. Gives the item and the warnings: each key of `file` it drops, and a hit location
// whose sides differ.
export function itemOf(file, { model, sounds, ownSounds, soundRange }) {
  const read = new Set()
  const number = (key) => {
    read.add(key)
    return toThousandth(+file[key] || 0)
  }
  const flag = (key) => number(key) === 1
  const pair = (min, max) => [number(min), number(max)]
  const warnings = []
  const item = { title: file.displayName, model }
  // Only a weapon whyLeftOut takes comes here, a bullet weapon or a melee one.
  read.add('displayName').add('weaponType').add('weaponClass')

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
    Object.assign(item, melee)
    if (soundRange !== null) item.sound_range = soundRange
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

  const used = /(Anim|Sound|SoundPlayer|Model|Icon|Effect)$|^noteTrackSound|^(segmentedReload|noPartialReload|reload\w*)$/
  const dropped = Object.entries(file).filter(([key, value]) => !read.has(key) && !used.test(key) && value !== '' && value !== '0')
  if (dropped.length) warnings.push(`dropped ${dropped.map(([key, value]) => `${key} ${value}`).join(', ')}`)
  return { item, warnings }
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
