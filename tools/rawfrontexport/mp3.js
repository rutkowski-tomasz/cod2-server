// MP3 decoding in Node, by minimp3 built to WebAssembly (minimp3/README.md): every MPEG-1 and MPEG-2 layer III file
// nL has, 22.05 kHz ones among them, with no program outside Node.
import { readFileSync } from 'node:fs'

const decoder = new WebAssembly.Module(readFileSync(new URL('./minimp3/minimp3.wasm', import.meta.url)))

// The MP3 `mp3`'s samples from -1 to 1, its channels averaged, and its rate; null for bytes that hold no MP3 frame.
export function decodeMp3(mp3) {
  const wasm = new WebAssembly.Instance(decoder, {}).exports
  wasm.decoder_init()
  wasm.decoder_set_mp3_data_size(mp3.byteLength)
  new Uint8Array(wasm.memory.buffer, wasm.decoder_mp3_data_offset(), mp3.byteLength).set(mp3)
  wasm.decoder_seek(-1)
  const duration = wasm.decoder_current_time()
  wasm.decoder_seek(0)
  const parts = []
  let rate = 0
  // A step decodes up to a second; one stuck on a few milliseconds each time stops after 50 a second of the file.
  for (let step = 0; step < Math.ceil(duration * 50); step++) {
    const left = duration - wasm.decoder_current_time()
    if (left <= 0.001) break
    // minimp3-wasm never returns when asked for its last frame whole, so its last few milliseconds are left out.
    wasm.decoder_decode(Math.min(1, left - 0.0005))
    const count = wasm.decode_results_num_samples()
    if (!count) break
    const channels = wasm.decode_results_num_channels()
    rate = wasm.decode_results_sampling_rate()
    const pcm = new Int16Array(wasm.memory.buffer, wasm.decoder_pcm_data_offset(), count)
    const values = new Float32Array(count / channels)
    for (let frame = 0; frame < values.length; frame++) {
      let sum = 0
      for (let channel = 0; channel < channels; channel++) sum += pcm[frame * channels + channel]
      values[frame] = sum / channels / 32768
    }
    parts.push(values)
  }
  if (!parts.length) return null
  const values = new Float32Array(parts.reduce((total, part) => total + part.length, 0))
  parts.reduce((at, part) => (values.set(part, at), at + part.length), 0)
  return { rate, values }
}
