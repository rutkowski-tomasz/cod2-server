// node --test tools/rawfrontexport/*.test.js: made-up MP3s of silent frames, MPEG-1 at 44.1 kHz in stereo and MPEG-2
// at 22.05 kHz in mono, as nL's round sounds are, decoded to one channel.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeMp3 } from './mp3.js'

// `count` frames of layer III of `header`'s four bytes, `size` bytes each, their side info and data zero: silence.
function silentMp3(header, size, count) {
  const frame = Buffer.alloc(size)
  Buffer.from(header).copy(frame)
  return Buffer.concat(Array.from({ length: count }, () => frame))
}

test('an MPEG-1 stereo and an MPEG-2 mono MP3 decode to one channel at their rates', () => {
  // 128 kb/s at 44.1 kHz, stereo: 417 bytes and 1152 samples a frame.
  const mpeg1 = decodeMp3(silentMp3([0xff, 0xfb, 0x90, 0x00], 417, 40))
  assert.equal(mpeg1.rate, 44100)
  // minimp3-wasm's last frame is left out.
  assert.ok(Math.abs(mpeg1.values.length - 40 * 1152) <= 1152, `${mpeg1.values.length} samples`)
  assert.ok(mpeg1.values.every((value) => value === 0))
  // 64 kb/s at 22.05 kHz, mono: 208 bytes and 576 samples a frame.
  const mpeg2 = decodeMp3(silentMp3([0xff, 0xf3, 0x80, 0xc0], 208, 40))
  assert.equal(mpeg2.rate, 22050)
  assert.ok(Math.abs(mpeg2.values.length - 40 * 576) <= 576, `${mpeg2.values.length} samples`)
})

test('bytes with no MP3 frame decode to nothing', () => {
  assert.equal(decodeMp3(Buffer.from('RIFF not an mp3')), null)
})
