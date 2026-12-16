// A map's ambient loop: the alias its script plays everywhere with ambientPlay, converted as a sound (sound.js), and
// the module `maps/<map>/ambient.server.luau` naming it, for the mod to play it looping.
import { readSoundAliases, loadsOn } from '../mapview/sound-aliases.js'
import { convertSoundOnce } from './sound.js'
import { luauModule } from './luau.js'

// The alias of the first ambientPlay("<alias>") in `code`, a map script's; null without one.
export function ambientAlias(code) {
  return /\bambientPlay\s*\(\s*"([^"]+)"/i.exec(code ?? '')?.[1] ?? null
}

// Converts the ambient loop `alias` of the map `name`, once a run as `sounds` keeps them. Gives the module's text, the
// files written and the warnings. An alias whose entry does not load on the map, by its loadspec, plays nothing in
// CoD2 (mp_cake's ambient_france), so it gives no sound either.
export function convertAmbient(name, alias, search, content, sounds) {
  const comment = `${name}'s ambient loop, from its script's ambientPlay, by cod2-server's rawfrontexport.`
  const none = (warnings) => ({ module: luauModule(comment, {}), files: [], warnings })
  if (!alias) return none([])
  const aliases = readSoundAliases(search)
  const entries = aliases.get(alias.toLowerCase())
  if (entries && !entries.some((entry) => loadsOn(entry, name))) return none([`ambient ${alias}: its loadspec leaves ${name} out, so CoD2 plays nothing`])
  const isNew = !sounds.has(alias)
  const converted = convertSoundOnce(alias, aliases, search, content, sounds)
  if (converted.why) return none([`ambient ${converted.why}`])
  return { module: luauModule(comment, { sound: converted.path }), files: isNew ? converted.files : [], warnings: [] }
}
