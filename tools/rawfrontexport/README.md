# rawfrontexport

Converts CoD2 assets into Raw Front's, for NL Infected (Raw Front's IN-89). This first part converts maps.

```bash
node tools/rawfrontexport/rawfrontexport.js map mp_box --out ~/Dev/nl-infected
cd ~/Dev/nl-infected && rawfront-tools import content --out nl-infected
rawfront-tools screenshot nl-infected/maps/mp_box/mp_box.map --pos 2.235,1.727,-15.646 --yaw 0 --pitch 0
node --test tools/rawfrontexport/*.test.js
```

`<map>` is an `~/Dev/nl-cod2-library/src/iwds` name, a map's `.iwd`, or a stock name like `mp_harbor`. Assets come from the map's iwd, then from the same sources as the other tools. The fog comes from the map's script, in the iwd or in `~/Dev/nl-cod2-library/src/scripts`. No dependencies beyond Node. It is built for Raw Front 0.17: run `rawfront-tools` in a folder whose `.rawfront-build` holds `0.17`.

## What it writes

| File | What |
|---|---|
| `content/maps/<map>/<map>.map.jsonc` | the map source: collision shapes, markers, lamps, triggers and placed props |
| `content/maps/<map>/props/geometry/world.gltf` | every drawn surface of the world, one mesh a material, each `solid: false`; its images as PNGs beside it |
| `content/maps/<map>/props/geometry/<part>.gltf` | each brush model (`script_brushmodel`, doors) as a part of its own, with clip meshes from its brushes; the file named by its `targetname`, `_2`, `_3`… where two would share a name |
| `content/maps/<map>/<map>_load.png` | the loading screen, `loadscreen_<map>`, when the map has one |
| `content/props/cod2/<xmodel>/<xmodel>.gltf` | each `misc_model`'s xmodel, its first LOD in its bind pose, each mesh `solid: false`, its see-through materials drawn from both sides as CoD2 draws a model's |
| `content/skies/<map>.hdr`, `nl-infected/skies/<map>.jsonc` | the map's sky and its own file |
| `content/maps/<map>/skies/<map>.hdr`, `nl-infected/maps/<map>/skies/<map>.jsonc` | the same sky again, for Raw Front 0.17's tools (see below) |
| `nl-infected/maps/<map>/<map>.jsonc` | the map's own file: title from `mp/<map>.arena`, `gametypes: ["zom"]`, `sky: { image: "skies/<map>" }`, fog |

`gltf.js` writes glTF 2.0 with one `.bin` beside it, and nothing for a glTF that would hold no node; a map or model that draws nothing places no prop. Skins and animations go in the same way: one more list each, their accessors from `accessor`.

The code: `map.js` converts a map, one function a kind of entity; `collision.js` makes its shapes and clip meshes, `layers.js` finds its blend layers, `floor.js` drops spawns, `triggers.js` its triggers, `source.js` writes the source, `sky.js` the sky, `materials.js` CoD2 materials as glTF's, `model.js` an xmodel as a prop, `axes.js` CoD2's axes as Raw Front's.

## How CoD2 maps into Raw Front

- **Axes:** a map's (x, y, z) inches are Raw Front's (x, z, −y) × 0.0254 metres; a model's (x, y, z) are (y, z, x), as CoD2 models face +X and Raw Front's +Z. A yaw is CoD2's + 90°.
- **Drawn surfaces:** blend techsets are `BLEND`, alpha-test ones and images with alpha (but `replace` techsets) `MASK` at 0.4, water a 55 % opaque `BLEND`, `unlit` techsets emissive, as mapview draws them. Tool, sky, decal and multiply or add blend materials are not drawn. A blend layer, a blend surface most of whose triangles have their middle on a surface of its model that hides what is behind it, in its plane (within 0.05 inch) and facing its way, as a sign painted on a wall, is drawn 2 mm off that surface along its normals, so the two do not flicker; one that fades by vertex alpha is not drawn. Every surface not drawn but tools and the sky is warned of, a missing material or image too.
- **Collision:** each brush is a `shape` of its faces. What stops players (contents solid, glass or player clip) is `tools/no_mantle`, `tools/ladder` on a ladder's faces, and the brush's surface clip within 2 inches of a `mantle_on` or `mantle_over` brush, as CoD2 mantles only there. What stops shots (solid, glass, shot clip) and projectiles (solid, glass, missile clip) is a second shape of `tools/clip_<surface>` with that `solid`, the surface CoD2's surface type; a brush of the surface default that stops all three is one shape with `solid: "all"`. Patch triangles are shapes of `tools/no_mantle` stopping everything, 256 triangles each.
- **Markers:** `mp_ctf_spawn_allied`, `mp_ctf_spawn_axis` and `mp_tdm_spawn` are `spawn_allies`, `spawn_axis` and `spawn_tdm`, each dropped onto the first floor below it, as nL's `placeSpawnpoint` drops spawns. `mp_global_intermission` is `intermission`, and each named `script_origin` a marker of its `targetname`.
- **Lamps:** each `light` is a point lamp: `range` its `radius` × 0.0254 (300 inches without), its `_color` kept, its intensity 18 candela per square metre of range, tuned so mp_box, mp_cake and mp_skyscraper are about as bright as mapview's lightmaps.
- **Props and parts:** a `misc_model` is a placed prop of its xmodel, scaled by `modelscale`; a `script_model` is a prop part named by its `targetname`; any other brush model is a part of its own prop, named by its `targetname` (`part_<entity>` without).
- **Triggers:** `trigger_use` and `trigger_use_touch` are `use`, `trigger_damage` `damage`, `trigger_lookat` `look`, the rest `touch`; their shapes their brushes (their bounds when compiled with none), `trigger_radius` a 16-sided cylinder. Their keys are the trigger's own, `targetname` among them, numbers as numbers, a key Raw Front's trigger takes as `cod2_<key>`.
- **Names:** a CoD2 name used more than once is `<name>_<n>`, from 0, as Raw Front's own numbering, `<name><n>`, clashes with CoD2's names: mp_cake's teleports `tp` and their targets `tp1` and `tp2`. Spawns keep Raw Front's numbering.
- **Sky:** CoD2's skybox faces made one HDR photo, latitude by longitude, or mapview's flat sky colour for a map without a sky material. A small sun 2000 times the sky's mean light is painted in toward `worldspawn`'s `sundirection` (mapview's [−50, 40, 0] without), so the import finds it there. Its own file sets `sun_light` to `suncolor` × `sunlight` × 2.1 / 1.2, so mapview's default sun is Raw Front's default sun, and `time_of_day` to `day`, or `night` with `brightness` 0.25 for CoD2's night skies (`sky_black`, `creep_nightsky`, `sky_spooky_lf`, `sky_space`).
- **Fog:** exp fog's `half_distance` is ln 2 / density, cull fog's (near + far) / 2, in metres.

## Raw Front 0.17's sky lookup

The import checks a map's `sky.image` against the skies built at the mod's root, so the sky must be `skies/<map>`. But 0.17's tools look for the sky only in the map's folder and in stock when they draw the map: the import's pictures from above and `rawfront-tools screenshot`. So the sky is built twice, the second copy at `maps/<map>/skies/<map>`, where the map's folder holds `skies/<map>.sky`. The game finds the map's copy first. A copy in the map's folder alone fails the check; one in the mod's `skies/` alone fails the pictures from above.

## What is lost

- **Ladders and ledges on parts.** A prop's faces cannot be `tools/ladder` or `tools/no_mantle`, so a part's clips are plain: anything on a moving brush model is mantled over and no ladder there is climbed.
- **Patch surfaces.** Patch triangles carry no material, so bullets hit them as the surface default.
- **Vertex-faded blend layers and decals**, which are not drawn. Raw Front 0.17 reads a glTF's vertex colours only as the weights of a layered material's layers, never as alpha. Layered materials could draw CoD2's faded layers, by finding each layer's triangles in the surface under it; of the 82 maps of nl-cod2-library only mp_throne's `v_woodfloor01dec` fades.
- **Weapons on the floor** (`weapon_*`) and other entities the game spawns from script.
