// A CoD2 weapon's sounds as its Raw Front item's `sounds` and `own_sounds`, each alias converted once (sound.js).
import { readSoundAliases } from '../mapview/sound-aliases.js'
import { convertSoundOnce } from './sound.js'
import { isMelee, isThrowable } from './item.js'
import { METRES_PER_INCH } from './axes.js'
import { toMillimetre, toThousandth } from './numbers.js'

// The sounds each animation plays, by the weapon file's keys: others hear `<key>`, the holder `<key>Player`.
const SOUNDS = [
  { name: 'fire', key: 'fireSound' },
  { name: 'fire_last', key: 'lastShotSound' },
  { name: 'rechamber', key: 'rechamberSound' },
  { name: 'reload', key: 'reloadSound' },
  { name: 'reload_empty', key: 'reloadEmptySound' },
  { name: 'reload_start', key: 'reloadStartSound' },
  { name: 'reload_end', key: 'reloadEndSound' },
  { name: 'melee', key: 'meleeSwipeSound' },
  { name: 'hold', key: 'pullbackSound' },
  { name: 'raise', key: 'raiseSound' },
  { name: 'lower', key: 'putawaySound' },
  { name: 'fire_loop', key: 'loopFireSound' },
  { name: 'fire_stop', key: 'stopFireSound' },
]
// Those a melee weapon plays, and a throwable.
const MELEE_SOUNDS = ['melee', 'raise', 'lower']
const THROWABLE_SOUNDS = ['fire', 'hold', 'raise', 'lower']
// The keys naming the sounds a view animation's notetracks play, by the notetrack's name in lower case.
const NOTETRACK_SOUNDS = ['A', 'B', 'C', 'D'].map((letter) => [`notetracksound${letter.toLowerCase()}`, `noteTrackSound${letter}`])

// The sounds of the weapon file `file`, whose `clips` of `anims` last `lengths` seconds by name: `others`, what others
// hear by animation; `own`, what the holder hears, with each clip's notetrack sounds; `soundRange`, the fire alias's
// dist_max in metres or null; the files written and the warnings. `sounds` keeps the aliases converted, by name.
export function convertWeaponSounds(file, { clips, anims, lengths }, { search, content, sounds }) {
  const files = []
  const warnings = []
  const aliases = readSoundAliases(search)
  const sound = (alias) => {
    if (!alias) return null
    const isNew = !sounds.has(alias)
    const converted = convertSoundOnce(alias, aliases, search, content, sounds)
    if (isNew && converted.why) warnings.push(converted.why)
    if (isNew && !converted.why) files.push(...converted.files)
    return converted.why ? null : converted
  }
  const entry = (converted) => [toThousandth(converted.delaySeconds), converted.path]
  const played = new Set(['fire', 'fire_last', 'fire_loop', 'fire_stop', 'hold', 'rechamber', 'reload', 'reload_empty', 'reload_start', 'reload_end', ...clips.map((clip) => clip.name)])
  const others = {}
  const own = {}
  for (const { name: animation, key } of SOUNDS) {
    if (!played.has(animation) || (isMelee(file) && !MELEE_SOUNDS.includes(animation)) || (isThrowable(file) && !THROWABLE_SOUNDS.includes(animation))) continue
    const heard = sound(file[key])
    const ownHeard = sound(file[`${key}Player`])
    if (heard) others[animation] = [entry(heard)]
    if (ownHeard) own[animation] = [entry(ownHeard)]
  }
  for (const clip of clips) {
    const notes = (anims[clip.anim].notes ?? []).flatMap(({ name: note, share }) => {
      const key = NOTETRACK_SOUNDS.find(([track]) => track === note.toLowerCase())?.[1]
      const heard = key && sound(file[key])
      return heard ? [[toThousandth(share * lengths[clip.name] + heard.delaySeconds), heard.path]] : []
    })
    if (notes.length) own[clip.name] = [...(own[clip.name] ?? others[clip.name] ?? []), ...notes]
  }
  const fire = sound(file.fireSound)
  const soundRange = fire ? Math.min(1000, toMillimetre(fire.distanceMax * METRES_PER_INCH)) : null
  return { others, own, soundRange, files, warnings }
}
