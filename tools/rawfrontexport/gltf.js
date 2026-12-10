// A glTF 2.0 writer: images by file, materials, meshes, nodes, skins and animations, written as a .gltf beside its .bin.
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, basename } from 'node:path'

const FLOAT = 5126
const UNSIGNED_SHORT = 5123
const UNSIGNED_INT = 5125
const ARRAY_BUFFER = 34962
const ELEMENT_ARRAY_BUFFER = 34963

export class Gltf {
  constructor(generator = 'cod2-server tools/rawfrontexport') {
    this.json = { asset: { version: '2.0', generator }, scene: 0, scenes: [{ nodes: [] }], extensionsUsed: [], nodes: [], meshes: [], skins: [], animations: [], materials: [], textures: [], images: [], samplers: [{}], accessors: [], bufferViews: [], buffers: [] }
    this.chunks = []
    this.byteLength = 0
    this.imageIndex = new Map()
  }

  // `values` as an accessor of `type` (SCALAR, VEC2, VEC3, VEC4, MAT4), each component `componentType`; positions
  // and an animation's times take their bounds, as glTF asks.
  accessor(values, type, componentType = FLOAT, { bounds = false, target } = {}) {
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]
    const Typed = { [FLOAT]: Float32Array, [UNSIGNED_SHORT]: Uint16Array, [UNSIGNED_INT]: Uint32Array }[componentType]
    const typed = values instanceof Typed ? values : Typed.from(values)
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength)
    const view = { buffer: 0, byteOffset: this.byteLength, byteLength: bytes.length }
    if (target) view.target = target
    this.chunks.push(bytes)
    this.byteLength += bytes.length
    const pad = (4 - (this.byteLength % 4)) % 4
    if (pad) { this.chunks.push(Buffer.alloc(pad)); this.byteLength += pad }
    const accessor = { bufferView: this.json.bufferViews.push(view) - 1, componentType, count: typed.length / width, type }
    if (bounds) {
      accessor.min = Array(width).fill(Infinity)
      accessor.max = Array(width).fill(-Infinity)
      for (let i = 0; i < typed.length; i++) {
        accessor.min[i % width] = Math.min(accessor.min[i % width], typed[i])
        accessor.max[i % width] = Math.max(accessor.max[i % width], typed[i])
      }
    }
    return this.json.accessors.push(accessor) - 1
  }

  // The texture of the image file `uri`, beside the .gltf; one texture a file.
  texture(uri) {
    if (!this.imageIndex.has(uri)) {
      const image = this.json.images.push({ uri }) - 1
      this.imageIndex.set(uri, this.json.textures.push({ source: image, sampler: 0 }) - 1)
    }
    return this.imageIndex.get(uri)
  }

  // `alpha` is OPAQUE, MASK (cut at `cutoff`) or BLEND; `color` multiplies the image, its alpha too; an `unlit`
  // material is lit by nothing. Either glows its image by `glow`, [r, g, b], on top of its light; an unlit one without
  // a `glow` by `color`. A glow past 1 is its colour, largest part 1, and KHR_materials_emissive_strength's strength,
  // as glTF's emissive factor stops at 1.
  material({ name, image, alpha = 'OPAQUE', cutoff = 0.5, color = [1, 1, 1, 1], unlit = false, glow, doubleSided = false, extras }) {
    const pbr = { baseColorFactor: unlit ? [0, 0, 0, color[3]] : color, metallicFactor: 0, roughnessFactor: 1 }
    if (image) pbr.baseColorTexture = { index: this.texture(image) }
    const material = { name, pbrMetallicRoughness: pbr }
    const emissive = glow ?? (unlit ? color.slice(0, 3) : undefined)
    const strength = emissive && Math.max(...emissive)
    if (image && strength > 0) {
      Object.assign(material, { emissiveTexture: { index: this.texture(image) }, emissiveFactor: strength > 1 ? emissive.map((part) => part / strength) : emissive })
      if (strength > 1) {
        material.extensions = { KHR_materials_emissive_strength: { emissiveStrength: strength } }
        if (!this.json.extensionsUsed.includes('KHR_materials_emissive_strength')) this.json.extensionsUsed.push('KHR_materials_emissive_strength')
      }
    }
    if (alpha !== 'OPAQUE') material.alphaMode = alpha
    if (alpha === 'MASK') material.alphaCutoff = cutoff
    if (doubleSided) material.doubleSided = true
    if (extras) material.extras = extras
    return this.json.materials.push(material) - 1
  }

  // Each primitive: positions, normals and uvs as flat arrays, indices, and its material's index, none for a clip; a
  // skinned one also each corner's four joints and weights. Gives null for a mesh of no triangles, which glTF cannot
  // hold.
  mesh(name, primitives) {
    const drawn = primitives.filter((primitive) => primitive.indices.length)
    if (!drawn.length) return null
    const built = drawn.map(({ positions, normals, uvs, joints, weights, indices, material }) => {
      const attributes = { POSITION: this.accessor(positions, 'VEC3', FLOAT, { bounds: true, target: ARRAY_BUFFER }) }
      if (normals) attributes.NORMAL = this.accessor(normals, 'VEC3', FLOAT, { target: ARRAY_BUFFER })
      if (uvs) attributes.TEXCOORD_0 = this.accessor(uvs, 'VEC2', FLOAT, { target: ARRAY_BUFFER })
      if (joints) attributes.JOINTS_0 = this.accessor(joints, 'VEC4', UNSIGNED_SHORT, { target: ARRAY_BUFFER })
      if (weights) attributes.WEIGHTS_0 = this.accessor(weights, 'VEC4', FLOAT, { target: ARRAY_BUFFER })
      const primitive = { attributes, indices: this.accessor(indices, 'SCALAR', UNSIGNED_INT, { target: ELEMENT_ARRAY_BUFFER }) }
      if (material !== undefined) primitive.material = material
      return primitive
    })
    return this.json.meshes.push({ name, primitives: built }) - 1
  }

  // A skin of the nodes `joints`, each bound where `inverseBindMatrices` (16 numbers a joint, column by column)
  // undoes.
  skin(joints, inverseBindMatrices) {
    return this.json.skins.push({ joints, inverseBindMatrices: this.accessor(inverseBindMatrices, 'MAT4') }) - 1
  }

  // An animation of `channels`, each moving a node's `path` (translation or rotation) through `values` at `times`
  // seconds, linearly.
  animation(name, channels) {
    const samplers = []
    const built = channels.map(({ node, path, times, values }) => {
      const input = this.accessor(times, 'SCALAR', FLOAT, { bounds: true })
      const output = this.accessor(values, path === 'rotation' ? 'VEC4' : 'VEC3')
      const sampler = samplers.push({ input, output, interpolation: 'LINEAR' }) - 1
      return { sampler, target: { node, path } }
    })
    return this.json.animations.push({ name, channels: built, samplers }) - 1
  }

  // A node at the scene's root unless another's `children` names it.
  node({ name, mesh, skin, translation, rotation, scale, children, extras }, { root = true } = {}) {
    const node = { name }
    if (mesh !== undefined) node.mesh = mesh
    if (skin !== undefined) node.skin = skin
    if (translation) node.translation = translation
    if (rotation) node.rotation = rotation
    if (scale) node.scale = scale
    if (children?.length) node.children = children
    if (extras) node.extras = extras
    const index = this.json.nodes.push(node) - 1
    if (root) this.json.scenes[0].nodes.push(index)
    return index
  }

  // Writes `path` (.gltf) and its buffer beside it, and gives both paths; writes nothing and gives null when no node
  // was added, as a glTF of nothing draws nothing.
  write(path) {
    if (!this.json.nodes.length) return null
    mkdirSync(dirname(path), { recursive: true })
    const bin = path.replace(/\.gltf$/, '.bin')
    const json = Object.fromEntries(Object.entries(this.json).filter(([, value]) => !Array.isArray(value) || value.length))
    if (!json.textures) delete json.samplers
    json.buffers = [{ uri: basename(bin), byteLength: this.byteLength }]
    writeFileSync(path, JSON.stringify(json))
    writeFileSync(bin, Buffer.concat(this.chunks))
    return [path, bin]
  }
}
