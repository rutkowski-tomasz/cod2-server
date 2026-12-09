// A glTF 2.0 writer: images by file, materials, meshes and nodes, written as a .gltf beside its .bin.
// Skins and animations go in the same way when a model needs them: one more list each, its accessors from `accessor`.
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, basename } from 'node:path'

const FLOAT = 5126
const UNSIGNED_SHORT = 5123
const UNSIGNED_INT = 5125
const ARRAY_BUFFER = 34962
const ELEMENT_ARRAY_BUFFER = 34963

export class Gltf {
  constructor(generator = 'cod2-server tools/rawfrontexport') {
    this.json = { asset: { version: '2.0', generator }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: [{}], accessors: [], bufferViews: [], buffers: [] }
    this.chunks = []
    this.byteLength = 0
    this.imageIndex = new Map()
  }

  // `values` as an accessor of `type` (SCALAR, VEC2, VEC3, VEC4), each component `componentType`; positions take
  // their bounds, as glTF asks.
  accessor(values, type, componentType = FLOAT, { bounds = false, target } = {}) {
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type]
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
  // material glows its image, unlit by anything.
  material({ name, image, alpha = 'OPAQUE', cutoff = 0.5, color = [1, 1, 1, 1], unlit = false, doubleSided = false, extras }) {
    const pbr = { baseColorFactor: unlit ? [0, 0, 0, color[3]] : color, metallicFactor: 0, roughnessFactor: 1 }
    if (image) pbr.baseColorTexture = { index: this.texture(image) }
    const material = { name, pbrMetallicRoughness: pbr }
    if (unlit && image) Object.assign(material, { emissiveTexture: { index: this.texture(image) }, emissiveFactor: color.slice(0, 3) })
    if (alpha !== 'OPAQUE') material.alphaMode = alpha
    if (alpha === 'MASK') material.alphaCutoff = cutoff
    if (doubleSided) material.doubleSided = true
    if (extras) material.extras = extras
    return this.json.materials.push(material) - 1
  }

  // Each primitive: positions, normals and uvs as flat arrays, indices, and its material's index, none for a clip.
  // Gives null for a mesh of no triangles, which glTF cannot hold.
  mesh(name, primitives) {
    const drawn = primitives.filter((primitive) => primitive.indices.length)
    if (!drawn.length) return null
    const built = drawn.map(({ positions, normals, uvs, indices, material }) => {
      const attributes = { POSITION: this.accessor(positions, 'VEC3', FLOAT, { bounds: true, target: ARRAY_BUFFER }) }
      if (normals) attributes.NORMAL = this.accessor(normals, 'VEC3', FLOAT, { target: ARRAY_BUFFER })
      if (uvs) attributes.TEXCOORD_0 = this.accessor(uvs, 'VEC2', FLOAT, { target: ARRAY_BUFFER })
      const primitive = { attributes, indices: this.accessor(indices, 'SCALAR', UNSIGNED_INT, { target: ELEMENT_ARRAY_BUFFER }) }
      if (material !== undefined) primitive.material = material
      return primitive
    })
    return this.json.meshes.push({ name, primitives: built }) - 1
  }

  // A node at the scene's root unless another's `children` names it.
  node({ name, mesh, translation, rotation, scale, children, extras }, { root = true } = {}) {
    const node = { name }
    if (mesh !== undefined) node.mesh = mesh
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
