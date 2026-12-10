// CoD2 sound aliases as Raw Front sounds: each alias's first WAV or MP3 (mp3.js) as `content/sounds/<alias>.wav`, further ones as
// `<alias>_2.wav`…, each one channel of 16 bits baked at the alias's middle volume; and the module
// `sounds/aliases.shared.luau`, each alias's sounds and its volume and pitch ranges, for a mod to play one as CoD2 did,
// written from the converter's own `content/sounds/aliases.json`, which keeps the aliases between runs and is never
// shipped.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { assetName } from './names.js'
import { luau } from './luau.js'
import { toThousandth } from './numbers.js'
import { recording } from './sources.js'
import { decodeMp3 } from './mp3.js'

const MODULE_HEAD = `-- Written by cod2-server's rawfrontexport: each CoD2 sound alias converted, its sounds, which one plays picked at
-- random, and the ranges CoD2 picks its volume and pitch from. Each sound is baked at the middle of its volume range.
return {
`

// Converts the alias `alias` of `aliases` (readSoundAliases') into `content`. Gives its first sound's path as an item
// names it, its delay and range in CoD2's inches, the files written and the module's entry, `{ name, sounds, volume,
// pitch }`; or `{ why }`.
export function convertSound(alias, aliases, search, content) {
  const entries = aliases.get(alias.toLowerCase())
  if (!entries) return { why: `no sound alias ${alias}` }
  const name = assetName(alias)
  const files = []
  const sounds = []
  for (const entry of entries) {
    const bytes = search.read(entry.file)
    const isMp3 = /\.mp3$/i.test(entry.file)
    const samples = bytes && (isMp3 ? decodeMp3(bytes) : monoSamples(bytes))
    if (!samples) return { why: `${alias}: ${entry.file} ${bytes ? `is not ${isMp3 ? 'an MP3' : 'a PCM WAV'}` : 'is missing'}` }
    const stem = sounds.length ? `${name}_${sounds.length + 1}` : name
    const path = join(content, 'sounds', `${stem}.wav`)
    writeWav(path, samples.rate, samples.values, (entry.volMin + entry.volMax) / 2)
    files.push(path)
    sounds.push(`sounds/${stem}`)
  }
  const [first] = entries
  const entry = { name, sounds, volume: [toThousandth(first.volMin), toThousandth(first.volMax)], pitch: [toThousandth(first.pitchMin), toThousandth(first.pitchMax)] }
  return { path: sounds[0], delaySeconds: first.delayMs / 1000, distanceMax: first.distMax, files, entry }
}

// convertSound's of `alias`, converted once a run: `sounds` keeps each alias converted, by name, with the sources it
// was read from, `sources`, which `search` notes again (sources.js' recording) each time it is asked for, so
// an asset reusing a sound another converted names its sources too.
export function convertSoundOnce(alias, aliases, search, content, sounds) {
  if (!sounds.has(alias)) {
    const read = recording(search)
    sounds.set(alias, { ...convertSound(alias, aliases, read, content), sources: read.sources })
  }
  const converted = sounds.get(alias)
  for (const source of converted.sources) search.note?.(source)
  return converted
}

// Adds `entries` (convertSound's) to `<content>/sounds/aliases.json`, keeping the aliases it held before, and writes
// `<mod>/sounds/aliases.shared.luau` of them all. Gives the module's path.
export function writeAliasModule({ content, mod }, entries) {
  const data = join(content, 'sounds', 'aliases.json')
  const byName = existsSync(data) ? JSON.parse(readFileSync(data, 'utf8')) : {}
  for (const { name, ...alias } of entries) byName[name] = alias
  const names = Object.keys(byName).sort()
  mkdirSync(dirname(data), { recursive: true })
  writeFileSync(data, `${JSON.stringify(Object.fromEntries(names.map((name) => [name, byName[name]])), null, 2)}\n`)
  mkdirSync(join(mod, 'sounds'), { recursive: true })
  const path = join(mod, 'sounds', 'aliases.shared.luau')
  writeFileSync(path, `${MODULE_HEAD}${names.map((name) => `\t${name} = ${luau(byName[name], 1)},\n`).join('')}}\n`)
  return path
}

// A PCM WAV's samples from -1 to 1, its channels averaged, and its rate; null for another format.
export function monoSamples(wav) {
  if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return null
  let format = null
  for (let at = 12; at + 8 <= wav.length; ) {
    const id = wav.toString('latin1', at, at + 4)
    const size = wav.readUInt32LE(at + 4)
    if (id === 'fmt ') format = { code: wav.readUInt16LE(at + 8), channels: wav.readUInt16LE(at + 10), rate: wav.readUInt32LE(at + 12), bits: wav.readUInt16LE(at + 22) }
    if (id === 'data' && format) {
      if (format.code !== 1 || ![8, 16].includes(format.bits)) return null
      const width = format.bits / 8
      const frames = Math.floor(Math.min(size, wav.length - at - 8) / (width * format.channels))
      const values = new Float32Array(frames)
      for (let frame = 0; frame < frames; frame++) {
        let sum = 0
        for (let channel = 0; channel < format.channels; channel++) {
          const offset = at + 8 + (frame * format.channels + channel) * width
          sum += width === 2 ? wav.readInt16LE(offset) / 32768 : (wav[offset] - 128) / 128
        }
        values[frame] = sum / format.channels
      }
      return { rate: format.rate, values }
    }
    at += 8 + size + (size & 1)
  }
  return null
}

// Writes `values` (-1 to 1) times `volume` as a WAV of one channel of 16 bits at `rate`.
export function writeWav(path, rate, values, volume) {
  const data = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value * volume)) * 32767), i * 2))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'latin1')
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8, 'latin1')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'latin1')
  header.writeUInt32LE(data.length, 40)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.concat([header, data]))
}
