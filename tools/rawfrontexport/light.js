// CoD2's light that Raw Front 0.17 has no light for, as a glow on each drawn surface: its ambient, the floor of its
// lightmaps, or all of it on a map without lightmaps; and the hue CoD2 takes a `_color` as.
import { parseVec } from '../mapview/math.js'
import { newell } from './collision.js'
import { toThousandth } from './numbers.js'

// What a map compiled without lightmaps is lit by: CoD2 draws it fullbright.
export const FULLBRIGHT = [1, 1, 1]
// The darkest share of a map's drawn area its lightmaps' floor leaves out, as corners lit by nothing.
const DARKEST_SHARE = 0.05
// The least ambient light that glows: a lower one is the fringe of lamps that Raw Front's lamps light too, as mp_box's
// floor of 0.07, mp_vegashi's of 0.03 and mp_cake's ambient of 0.05, which look as mapview without a glow.
const AMBIENT_LEAST = 0.1
// The share of a map's drawn area the sun reaches, by its lightmaps' sun page, from which Raw Front's sun and sky light
// it in its ambient's place: CoD2 lights the shade by its ambient, Raw Front by its sky's bounced light. Picked from
// spawn screenshots against mapview: mp_skyscraper (0.34), mp_skatepark (0.26) and mp_ski (0.24) are brighter with a
// glow than mapview, mp_kondom (0.22), mp_sphincters (0.19), mp_tymbark (0.15) and mp_kizo (0.08) darker without one.
// mp_california (0.35) misses: its spawn is darker than mapview without a glow.
const SUNLIT_SHARE = 0.23
// The brightness of an image's texels its glow is reckoned from: the one brighter than this share of them. Brighter
// than the mean, so a dark image with bright marks (mp_throne's digits) does not glow its marks past white.
const REFERENCE_SHARE = 0.75
// The most of white the glow brings a colour to, as the tone map reaches 1 only at infinite light.
const MOST_SHOWN = 0.95

// CoD2 takes a `_color` as its hue alone: its lightmaps are as bright under a light's grey of 0.5 as under white. So
// the colour is scaled until its largest part is 1; `fallback` without one.
export function hueOf(color, fallback) {
  const given = color ? parseVec(color) : fallback
  const largest = Math.max(...given)
  return largest > 0 ? given.map((part) => part / largest) : given
}

// The light, [r, g, b], every drawn surface of a map glows by, from its `worldspawn` and `lightmaps`, the light of its
// lightmaps (`lightmapLight`'s), or none for a map compiled without them.
// - Without lightmaps, FULLBRIGHT, as CoD2 draws such a map, whatever its sky.
// - Where the sun reaches SUNLIT_SHARE of it or more, none: Raw Front's sky lights its shade.
// - Else `worldspawn`'s `ambient` in its `_color`'s hue (none without a `_color`, as cod2rad reads it), or its
//   lightmaps' floor where that is more; none below AMBIENT_LEAST.
export function mapAmbient(worldspawn, lightmaps) {
  if (!lightmaps) return FULLBRIGHT
  if (lightmaps.sunShare >= SUNLIT_SHARE) return [0, 0, 0]
  const ambient = hueOf(worldspawn._color, [0, 0, 0]).map((part, c) => Math.max(part * +(worldspawn.ambient ?? 0), lightmaps.floor[c]))
  return Math.max(...ambient) >= AMBIENT_LEAST ? ambient.map(toThousandth) : [0, 0, 0]
}

// What the drawn surfaces of the brush model `model` show of their `lightmaps`, each texel the mean of its page's four
// coefficients as mapview lights by them: `floor`, [r, g, b], the light all but the darkest DARKEST_SHARE of their area
// gets, and `sunShare`, the share of their area the sun reaches. A map's lamps light far in CoD2, which compiles them
// with bounced light: mp_castleofgrass sets no ambient, yet its lightmaps are 0.16 even there, where Raw Front's lamps,
// falling off with the square of the distance, leave it dark.
export function lightmapLight(model, vertex, lightmaps, looks) {
  const samples = []
  for (const soup of model.soups) {
    if (soup.lightmap < 0 || looks.material(soup.material).skip) continue
    const [red, green, blue, sun] = lightmaps[soup.lightmap]
    for (const triangle of soup.triangles) {
      const corners = triangle.map(vertex)
      const [u, v] = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner.lmuv[axis], 0) / 3)
      const light = [red, green, blue].map((page) => texel(page, u, v).reduce((sum, part) => sum + part, 0) / 4 / 255)
      samples.push({ light, sun: texel(sun, u, v)[0] / 255, area: triangleArea(corners.map((corner) => corner.position)) })
    }
  }
  const total = samples.reduce((sum, sample) => sum + sample.area, 0)
  const floor = [0, 1, 2].map((c) => {
    let darker = 0
    for (const sample of samples.toSorted((a, b) => a.light[c] - b.light[c])) {
      darker += sample.area
      if (darker >= DARKEST_SHARE * total) return sample.light[c]
    }
    return 0
  })
  return { floor, sunShare: total > 0 ? samples.reduce((sum, sample) => sum + sample.sun * sample.area, 0) / total : 0 }
}

// The RGBA bytes of `page` ({ width, height, rgba }) at (u, v).
function texel(page, u, v) {
  const x = Math.min(page.width - 1, Math.max(0, Math.floor(u * page.width)))
  const y = Math.min(page.height - 1, Math.max(0, Math.floor(v * page.height)))
  const offset = (y * page.width + x) * 4
  return [...page.rgba.subarray(offset, offset + 4)]
}

export const triangleArea = (points) => Math.hypot(...newell(points)) / 2

// The brightness of an image's REFERENCE_SHARE texel (0 to 1, sRGB-encoded), as each way of drawing it shows its
// texels: `opaque` all of them, `cut` those whose alpha is `cutoff` or more, `blended` each as much as its alpha.
export function referencesOf(rgba, cutoff) {
  const counts = { opaque: new Float64Array(256), cut: new Float64Array(256), blended: new Float64Array(256) }
  for (let i = 0; i < rgba.length; i += 4) {
    const brightness = Math.round(luma([rgba[i], rgba[i + 1], rgba[i + 2]]))
    const alpha = rgba[i + 3] / 255
    counts.opaque[brightness] += 1
    if (alpha >= cutoff) counts.cut[brightness] += 1
    counts.blended[brightness] += alpha
  }
  return Object.fromEntries(Object.entries(counts).map(([way, count]) => [way, shareAt(count, REFERENCE_SHARE)]))
}

// The brightness, 0 to 1, that `share` of the texels counted by brightness in `count` are at or below.
function shareAt(count, share) {
  const total = count.reduce((sum, part) => sum + part, 0)
  let below = 0
  for (let brightness = 0; brightness < 256; brightness++) {
    below += count[brightness]
    if (total > 0 && below >= share * total) return brightness / 255
  }
  return 0
}

// How much a surface glows its image, [r, g, b], to show what the `ambient` light, [r, g, b], shows of it in CoD2, its
// image's REFERENCE_SHARE texel `reference` bright (0 to 1, sRGB-encoded). CoD2 multiplies the sRGB colour by its light,
// so a dark image under a dim light is dark but readable; Raw Front multiplies the linear colour and tone maps it (at
// the exposure of 1 a map without `exposure` keeps), whose toe sinks dark colours toward black. So the glow brings the
// reference, tone mapped, to reference × the ambient's brightness: more on a dark image than on a bright one. It is one
// number a material times the ambient's hue, so it keeps the image's colours.
export function glowOf(reference, ambient) {
  const brightness = luma(ambient)
  if (!(reference > 0) || !(brightness > 0)) return undefined
  const scale = untoneMapped(linear(Math.min(reference * brightness, MOST_SHOWN))) / linear(reference)
  return ambient.map((part) => toThousandth((scale * part) / brightness))
}

// The brightness of a colour by Rec. 709's weights.
export const luma = ([red, green, blue]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue

// An sRGB-encoded channel's linear light.
export const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

// Raw Front 0.17's tone map, Narkowicz's ACES fit, of the linear light `x`.
export const toneMapped = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)

// The light the tone map maps to `shown`, the root of (2.43 shown - 2.51) x² + (0.59 shown - 0.03) x + 0.14 shown.
function untoneMapped(shown) {
  const [a, b, c] = [2.43 * shown - 2.51, 0.59 * shown - 0.03, 0.14 * shown]
  return (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a)
}
