import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { materials } from './materials.js'

// A CoD2 material file of `image` and `techset`, its state bits culling back faces.
function materialFile(name, image, techset) {
  const strings = Buffer.from(`${name}\0${image}\0${techset}\0`, 'latin1')
  const buf = Buffer.alloc(0x50 + strings.length)
  strings.copy(buf, 0x50)
  buf.writeUInt32LE(0x50, 0x00)
  buf.writeUInt32LE(0x50 + name.length + 1, 0x04)
  buf.writeUInt32LE(0x28128812, 0x2c)
  buf.writeUInt32LE(0x50 + name.length + image.length + 2, 0x38)
  return buf
}

// A 4 by 4 opaque white IWI, uncompressed ARGB.
function imageFile() {
  const header = Buffer.alloc(28)
  header.write('IWi', 0, 'latin1')
  header[3] = 5
  header[4] = 1
  header.writeUInt16LE(4, 6)
  header.writeUInt16LE(4, 8)
  header.writeUInt16LE(1, 10)
  return Buffer.concat([header, Buffer.alloc(4 * 4 * 4, 0xff)])
}

test('a material no iwd has is drawn as CoD2\'s $default, under its own name', (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(folder, { recursive: true, force: true }))
  const files = { 'materials/$default': materialFile('$default', 'default', 'default'), 'images/default.iwi': imageFile() }
  const { look } = materials({ read: (path) => files[path] ?? null }, folder)
  const drawn = look('mtl_char_dmbrn')
  assert.equal(drawn.skip, undefined)
  assert.equal(drawn.name, 'mtl_char_dmbrn')
  assert.equal(drawn.image, 'default.png')
  assert.equal(drawn.isDefault, true)
})
