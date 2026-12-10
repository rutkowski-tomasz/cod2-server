# rawfrontexport

Converts CoD2 assets into Raw Front's, for NL Infected (Raw Front's IN-89): maps, models, characters, weapons (guns, melee weapons, throwables and launchers), effects, sounds (WAV and MP3) and images, and nL's placements and rotation.

```bash
node tools/rawfrontexport/rawfrontexport.js all ~/Dev/nl-infected/convert.jsonc --tools rawfront-tools
node tools/rawfrontexport/rawfrontexport.js map mp_box --out ~/Dev/nl-infected
node tools/rawfrontexport/rawfrontexport.js model crate01 --out ~/Dev/nl-infected
node tools/rawfrontexport/rawfrontexport.js character american_normandy --out ~/Dev/nl-infected
node tools/rawfrontexport/rawfrontexport.js weapon mp40_mp --out ~/Dev/nl-infected --tools rawfront-tools
node tools/rawfrontexport/rawfrontexport.js effect fx/impacts/flesh_hit --out ~/Dev/nl-infected
node tools/rawfrontexport/rawfrontexport.js sound weap_mp40_fire --out ~/Dev/nl-infected
node tools/rawfrontexport/rawfrontexport.js image nl_img_mp40 --out ~/Dev/nl-infected
node tools/rawfrontexport/rawfrontexport.js placements ~/Dev/nl-infected/placements --out ~/Dev/nl-infected [--maps mp_box,mp_cake]
cd ~/Dev/nl-infected && rawfront-tools import content --out nl-infected
rawfront-tools screenshot nl-infected/maps/mp_box/mp_box.map --pos 2.235,1.727,-15.646 --yaw 0 --pitch 0
rawfront-tools screenshot nl-infected/weapons/mp40/mp40.item.luau --person first --act reload --frames 6
rawfront-tools screenshot nl-infected/effects/impacts_flesh_hit.effect --frames 8 --seed 2
rawfront-tools screenshot nl-infected/weapons/grenade/grenade.item.luau --person first --act throw --frames 6
node --test tools/rawfrontexport/*.test.js
```

`--out` is the mod's repo: sources go into its `content/`, the files the mod reads as they are into its `nl-infected/`. `all` writes into the folder of its `convert.jsonc`. `--tools` is Raw Front's published `rawfront-tools`, which `weapon` runs for its `convert`, in the repo, so its `.rawfront-build` picks the build.

`<map>` is an `~/Dev/nl-cod2-library/src/iwds` name, a map's `.iwd`, or a stock name like `mp_harbor`. Assets come from the map's iwd, then from the same sources as the other tools: stock CoD2 in `~/Dev/cod2-binaries`, then nL's `~/Dev/nl-cod2-zom-iwds/iwds`. The fog comes from the map's script, in the iwd or in `~/Dev/nl-cod2-library/src/scripts`. A skin is one of nL's `skins_config.gsc`. No dependencies beyond Node: MP3s decode in WebAssembly (`minimp3/`). It is built for Raw Front 0.17: run `rawfront-tools` in a folder whose `.rawfront-build` holds `0.17`.

The test converts mp_box, mp40_mp and flesh_hit, the last two through `/usr/local/bin/rawfront-tools` (`RAWFRONT_TOOLS` names another), skipped without it; the rest runs on made-up inputs.

## convert.jsonc

What `all` converts, and each asset's own settings:

```jsonc
{
  // The cod2-server commit the repo's convert.ts runs this converter from; the converter does not read it.
  "converter": "<commit>",
  "maps": ["mp_box"],
  "models": ["crate01"],
  // Each weapon's settings: "turn", degrees about x, y, z, for a viewmodel whose barrel is not along CoD2's +X; `all`
  // refuses --turn.
  "weapons": { "mp40_mp": {}, "beretta_mp": {}, "hbat_mp": { "turn": [0, 0, 0] } },
  "characters": ["american_normandy", "iwx_xenonnazi"],
  "effects": ["fx/impacts/flesh_hit"],
  "sounds": ["melee_swing_small"],
  "images": ["nl_img_mp40"],
  // The folder of nL's tables exported as CSV, from this file's folder; converted for the maps listed above alone.
  "placements": "placements"
}
```

Each list may be an object of settings by name instead. `all` also writes the repo's `ASSETS.md`: each asset, the iwds and folders its sources came from, and the files it wrote. A source from CoD2's own game, under `cod2-binaries` (`iw_*.iwd`, `localized_*_iw*.iwd` and the rest), is marked **Activision's**, to be replaced before release.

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
| `content/characters/<body>/<body>.gltf`, `<body>.skeleton.jsonc` | each body of a skin: skinned at its bind pose, every bone a joint, the skeleton naming CoD2's joints, so it plays Raw Front's movement |
| `content/characters/heads/<head>.gltf`, `content/characters/hats/<hat>.gltf` | each head and hat of a skin, a prop placed from the body's `j_head`, for a mod to `attach` to the `head` joint |
| `content/arms/<hands>/<hands>.gltf`, `<hands>.skeleton.jsonc` | a skin's first-person hands, `is_arms_only`, for `set_arms_model` |
| `content/weapons/<weapon>/` | what `rawfront-tools convert` makes of the weapon: its `.glb` without hands, each clip an `.animation.jsonc`, its grasps; `<weapon>` is the file's name without `_mp` |
| `nl-infected/weapons/<weapon>/<weapon>.item.luau` | its item file |
| `content/props/cod2/<xmodel>/<xmodel>.gltf` | a throwable's or a launcher's `projectileModel`, the model that flies |
| `content/effects/<fx path, / as _>.fx.json` | each effect: `fx/impacts/flesh_hit` is `effects/impacts_flesh_hit`; its images as PNGs beside it, a mark's as `<image>_mark.png`, a distortion's as `<image>_distortion.png`; the effects it runs and the xmodels its particles draw converted too |
| `content/effects/<weapon>_trail.fx.json`, `<weapon>_burst.fx.json` | a projectile's trail, riding it, and its burst |
| `content/sounds/<alias>.wav`, `<alias>_2.wav`… | each sound alias's files, WAV or MP3, one channel of 16 bits, baked at the middle of its volume range |
| `nl-infected/sounds/aliases.shared.luau` | each alias converted: its sounds, volume and pitch ranges, for a mod's scripted plays; written from `content/sounds/aliases.json`, which keeps them between runs and is not shipped |
| `content/images/<material>.png` | an image, and a weapon's `hudIcon`, for the mod's HUD; Raw Front 0.17's items have no icon |
| `content/images/kill_<weapon>.png` | a weapon's `killIcon`, by the name stock's kill feed draws (`weapons/icons.shared.luau`) |
| `nl-infected/maps/<map>/placements.server.luau` | a module returning the map's rows of nL's tables, one entry a line, each naming its `kind`; written for every map of the library the run converts, `return {}` for one with no rows |
| `nl-infected/rotation.server.luau` | a module returning `cod2_zom_rotation`: each map's `map`, `name`, `is_in_turn`, `min_player_count` and `max_player_count`, in nL's order |

`gltf.js` writes glTF 2.0 with one `.bin` beside it, and nothing for a glTF that would hold no node; a map or model that draws nothing places no prop.

The code: `rawfrontexport.js` runs the commands; `map.js` converts a map, one function a kind of entity; `collision.js` makes its shapes and clip meshes, `layers.js` finds its blend layers, `floor.js` drops spawns, `triggers.js` its triggers, `source.js` writes the source, `sky.js` the sky, `materials.js` CoD2 materials as glTF's, `model.js` an xmodel as a prop, `surfaces.js` an xmodel's surfaces as a glTF primitive, `axes.js` CoD2's axes as Raw Front's; `pose.js` poses rigs and xanims, `skinned.js` writes a rig as a skinned glTF with animations, `character.js` a skin, `skeletons.js` the skeleton files, `weapon.js` a weapon's model and its pieces joined, `weapon-sounds.js` its sounds, `weapon-effects.js` its effects and its projectile's files, `item.js` its item file, `effect.js` effects, `luau.js` Luau tables, `sound.js` sounds and their module, `mp3.js` MP3s, `image.js` images, `placements.js` nL's placements and rotation, `sources.js` ASSETS.md.

## How CoD2 maps into Raw Front

- **Axes:** a map's (x, y, z) inches are Raw Front's (x, z, −y) × 0.0254 metres; a model's (x, y, z) are (y, z, x), as CoD2 models face +X and Raw Front's +Z. A yaw is CoD2's + 90°.
- **Drawn surfaces:** blend techsets are `BLEND`, alpha-test ones and images with alpha (but `replace` techsets) `MASK` at 0.4, water a 55 % opaque `BLEND`, `unlit` techsets emissive, as mapview draws them. Tool, sky, decal and multiply or add blend materials are not drawn. A blend layer, a blend surface most of whose triangles have their middle on a surface of its model that hides what is behind it, in its plane (within 0.05 inch) and facing its way, as a sign painted on a wall, is drawn 2 mm off that surface along its normals, so the two do not flicker; one that fades by vertex alpha is not drawn. Every surface not drawn but tools and the sky is warned of, a missing material or image too.
- **Collision:** each brush is a `shape` of its faces. What stops players (contents solid, glass or player clip) is `tools/no_mantle`, `tools/ladder` on a ladder's faces, and the brush's surface clip within 2 inches of a `mantle_on` or `mantle_over` brush, as CoD2 mantles only there. What stops shots (solid, glass, shot clip) and projectiles (solid, glass, missile clip) is a second shape of `tools/clip_<surface>` with that `solid`, the surface CoD2's surface type; a brush of the surface default that stops all three is one shape with `solid: "all"`. Patch triangles are shapes of `tools/no_mantle` stopping everything, at most 256 triangles each, split evenly so none has fewer than the four faces Raw Front takes (mp_ftl's 7,938 are 32 shapes of 248). A map with two or three patch triangles in all, as mp_corals' two, writes each with its back face too: Raw Front's collision meets both sides of a face, so it stops as before. A lone triangle is first cut in two at the middle of its longest edge, as a shape also takes four corners.
- **Markers:** `mp_ctf_spawn_allied`, `mp_ctf_spawn_axis` and `mp_tdm_spawn` are `spawn_allies`, `spawn_axis` and `spawn_tdm`, each dropped onto the first floor below it, as nL's `placeSpawnpoint` drops spawns. `mp_global_intermission` is `intermission`, and each named `script_origin` a marker of its `targetname`.
- **Lamps:** each `light` is a point lamp: `range` its `radius` × 0.0254, its intensity 18 candela per square metre of range, tuned so mp_box, mp_cake and mp_skyscraper are about as bright as mapview's lightmaps. Its colour is its `_color` scaled until its largest part is 1, as CoD2 takes `_color` as a hue alone: mp_tank's `0.5 0.5 0.5` lights its lightmaps as brightly as mp_box's white. A light without a `radius` is left out and warned of, as cod2rad compiles no light from it.
- **Ambient light:** CoD2 adds `worldspawn`'s `ambient`, in its `_color`'s hue (none without a `_color`, as cod2rad reads it), to every lightmap, and its lamps, compiled with bounced light, reach far: mp_castleofgrass sets no ambient, yet its lightmaps are 0.16 even in its dark corners. Raw Front 0.17 has no flat light, and its lamps fall off with the square of the distance. So every drawn surface glows its image (glTF's emissive) by a map's ambient light:
  - a map compiled without lightmaps, as mp_bhouse and mp_echo, CoD2 draws fullbright, so its surfaces are lit by nothing and glow by all of it, whatever its sky; so does an `unlit` material on any map;
  - a map whose lightmaps' sun page lights 23 % of its drawn area or more, as mp_skyscraper and mp_california, glows not: Raw Front's sun and the sky's bounced light light its shade, where CoD2 lit it by its ambient;
  - any other's is the more of its `ambient` and its lightmaps' floor, the light all but the darkest 5 % of its drawn area gets (each channel the mean of a texel's four coefficients, as mapview lights by them), and none below 0.1, which is the fringe of lamps Raw Front's lamps light too (mp_box's floor of 0.07, mp_cake's ambient of 0.05).

  CoD2 multiplies an image's sRGB colour by its light; Raw Front its linear colour, then tone maps it, and its tone map sinks dark colours toward black. So a material's glow is one number times the ambient light's hue, keeping its image's colours: the light that brings its image's brightness, tone mapped at an exposure of 1, to that brightness × the ambient's, as mapview shows it. The brightness is that of its brighter texels, those brighter than three quarters of them, so a dark image with bright marks (mp_throne's digits) does not glow them past white; a cut image counts the texels its cutoff keeps, a blend each by its alpha, as Raw Front adds the glow before it blends. A glow past 1 is written as its colour and `KHR_materials_emissive_strength`.
- **Props and parts:** a `misc_model` is a placed prop of its xmodel, scaled by `modelscale`; a `script_model` is a prop part named by its `targetname`; any other brush model is a part of its own prop, named by its `targetname` (`part_<entity>` without).
- **Triggers:** `trigger_use` and `trigger_use_touch` are `use`, `trigger_damage` `damage`, `trigger_lookat` `look`, the rest `touch`; their shapes their brushes (their bounds when compiled with none), `trigger_radius` a 16-sided cylinder. Their keys are the trigger's own, `targetname` among them, numbers as numbers, a key Raw Front's trigger takes as `cod2_<key>`.
- **Names:** a CoD2 name used more than once is `<name>_<n>`, from 0, as Raw Front's own numbering, `<name><n>`, clashes with CoD2's names: mp_cake's teleports `tp` and their targets `tp1` and `tp2`. Spawns keep Raw Front's numbering.
- **Sky:** CoD2's skybox faces made one HDR photo, latitude by longitude, or mapview's flat sky colour for a map without a sky material. A small sun 2000 times the sky's mean light is painted in toward `worldspawn`'s `sundirection` (mapview's [−50, 40, 0] without), so the import finds it there. Its own file sets `sun_light` to `suncolor`, scaled until its largest part is 1, × (`sunlight` − `ambient`) × 2.1 / 1.2, the sun's hue and the sun less the ambient as cod2rad lights it, so mapview's default sun is Raw Front's default sun, and `time_of_day` to `day`, or `night` with `brightness` 0.25 for CoD2's night skies (`sky_black`, `creep_nightsky`, `sky_spooky_lf`, `sky_space`).
- **Fog:** exp fog's `half_distance` is ln 2 / density, cull fog's (near + far) / 2, in metres.

- **Characters:** a body's bones are its joints, bound where the model file puts them, a standing pose facing +Z; its `.skeleton.jsonc` names CoD2's `pelvis`, `j_spine2`…`j_ball_ri` as Raw Front's `hips`…`toes_r`. A head or hat is placed from the first body's `j_head`, not turned, for `attach(player, { bone = "head" })`.
- **First-person hands:** CoD2's viewmodel hands rest with every elbow on its wrist, so they are bound as they hold the MP40's idle (`viewmodel_mp40_idle`); their fingers' joints `_0` to `_2` are Raw Front's `_1` to `_3`, the tips `_3` no joint of Raw Front's.
- **A weapon's model:** its hands and gun in one glTF, the gun on the hands' `tag_weapon`, bound at the first frame of its idle. A gun part (`j_bolt`, `j_clip`) is a mesh hanging from its joint, not skinned (see Raw Front 0.17's convert, below). Markers: `muzzle` at `tag_flash`, `ejection` at `tag_brass`, and `sight` where the eye is at the end of `adsUpAnim`. It goes through `rawfront-tools convert <name>.gltf --weapon j_gun --turn 0,0,0`: CoD2's viewmodels have their barrel along +X, Raw Front's +Z in its axes, so they need no turn unless `convert.jsonc` gives one: the converted MP40 faces as stock's AK-74M does, its muzzle on +Z, and a turn of 90° about y lays it across the view.
- **A weapon's clips:** each played as modelview plays it, an action holding the idle's pose on the bones it does not move. `idleAnim`, `emptyIdleAnim`, `fireAnim`, `lastShotAnim`, `rechamberAnim`, `reloadAnim`, `reloadEmptyAnim`, `reloadStartAnim`, `reloadEndAnim`, `meleeAnim`, `holdFireAnim`, `raiseAnim`, `dropAnim`, `adsFireAnim`, `adsLastShotAnim` and `adsRechamberAnim` are `idle`, `idle_empty`, `fire`, `fire_last`, `rechamber`, `reload`, `reload_empty`, `reload_start`, `reload_end`, `melee`, `hold`, `raise`, `lower`, `aim_fire`, `aim_fire_last` and `aim_rechamber`. Reloads, `hold`, `raise` and `lower` last their times in the weapon file, as CoD2 stretches them; the rest play at their own speed. One whose xanim is its fallback's (`lastShotAnim` the same as `fireAnim`) is left out, as Raw Front plays the fallback. A melee weapon (`clipSize` 0) has no gun's clips, one without `aimDownSight` no aimed ones; aimed clips are moved so they start where the idle holds the gun.
- **An item file** by IN-106's weapon key table: inches to metres, a range of 8192 inches (CoD2's bullet trace), `penetration_depth` 0.4 for a `rifleBullet`, 0.8 for `armorPiercing`, else 0.2; a hit location's scale is the right side's, and the head's is `locHead`, as Raw Front has one head (`locHelmet` left out); a hip spread whose at-rest cone is above its most (model_1887_mp's 5 against 4) is the most at both, warned of; `sprint_raise_seconds` is `raiseTime`, as CoD2 has no sprint. A melee weapon is `magazine_round_count` 0 with `meleeDamage`. Every key it does not read is warned of.
- **A weapon's sounds:** others hear `<key>`, the holder `<key>Player`, each at its alias's delay; a view animation's notetracks play `noteTrackSoundA`…`D` in `own_sounds`, as CoD2 plays them in the view alone. `sound_range` is the fire alias's `dist_max`, at most 1000 m. A throwable plays `fire`, `hold` (`pullbackSound`), `raise` and `lower` alone.
- **A weapon's effects:** `muzzle_effect` is `worldFlashEffect`, `own_muzzle_effect` `viewFlashEffect` where it differs, `shell_effect` `shellEjectEffect`; a throwable takes none.
- **Throwables:** a `grenade` of `offhandClass` Frag Grenade is a throwable on `"lethal"` (G), of Smoke Grenade on `"tactical"` (Q): nL's frag, stun, ice, toxic meat, potato, molotov, big and zombie grenades. `magazine_round_count` is the more of `clipSize` and `maxAmmo`; `raise_seconds` is `holdFireTime`, the pin; `fire_interval_seconds` and `fire_delay_seconds` are `fireTime` and `fireDelay`; `can_cook` is `cookOffHold`. What one does where it lands, past its explosion, is the mod's.
- **Projectiles:** a throwable's, and a gun's whose `weaponType` is `projectile` (`rocket_mp`, `panzerschreck_mp`) or a `grenade` with no off hand (`launcher_mp`), which then fires one pellet. `model` is `projectileModel` as a prop; `speed` and `upward_speed` `projectileSpeed` and `projectileSpeedUp`; a grenade falls (`gravity_scale` 1), a rocket flies straight. `projImpactExplode` bursts it as it touches anything (`touch = "end"`), else it bounces, keeping the mean of `parallelDefaultBounce` and `perpendicularDefaultBounce`, as Raw Front has one scale for every surface, with `touch_sound` `sounds/grenade_bounce`: the `grenade_bounce_<surface>` aliases of Raw Front's surface names. `fuse_seconds` is `fuseTime`, at most 30; `explosion` `explosionRadius` (at most 50 m), `explosionInnerDamage` and `explosionOuterDamage`, none for a `projExplosionType` of none (the potato, toxic meat). `wobble` is `destabilizeDistance`, `destabilizationAngleMax`, `destabilizationBaseTime` and `destabilizationTimeReductionRatio`.
- **A projectile's trail and burst:** `effects/<weapon>_trail` copies `projTrailEffect`'s emitters, lights and marks, as an effect's runs do not ride, with a light of `projectileDLight` inches in `projectileRed`, `Green` and `Blue`, and `projectileSound` looping. `effects/<weapon>_burst` plays what CoD2's `G_ExplodeMissile` does for the default surface: a grenade's or a rocket's `fx/iw_impacts.csv` row `<type>_explode,default` and its `<type>_explode_default` alias, then `projExplosionEffect` and `projExplosionSound`, each heard to its `dist_max`.
- **Effects** by IN-114's CoD2 key table, as fxview's simulation reads them. CoD2's effect axes (x forward, y left, z up) are Raw Front's (z, x, y), the world's (x, y, z) Raw Front's (x, z, −y), inches × 0.0254, degrees to radians. A Particle is a `sprite`, an OrientedParticle `oriented`, a Tail `tail`, a Line a `beam` to `origin2` or traced 13 m (fxview's 512 inches), an Emitter `none` (or `model` with `useModel`) running its `emitfx` every `density` ± `variance` inches, a Light a light, a Decal a mark, an FxRunner the effect's runs, one for each of its count, spread over its delay. CoD2's gravity pulls up, Raw Front's down; a colour is sRGB, Raw Front's linear; a curve's scale past Raw Front's ±100 (a velocity's 440) goes into its keys. The blend is the first material's technique set's: distortion, `_add` additive, multiply, else alpha; its grid of frames a sheet. An emitter whose materials are cut into different grids is one emitter a grid, each its share of the count, as Raw Front cuts every image of an emitter by one sheet. `usePhysics` is `ground`, `impactKills` its `is_ended`, `impactfx` a run at the ground (at a traced beam's end). A Light's range is its largest size; its intensity follows its alpha and its size squared, 5.6 candela a square metre of range at its peak, stock's muzzle flash. An effect that runs one it is run from has that run left out.
- **MP3:** a sound alias whose file is an MP3 is decoded in Node by [minimp3](https://github.com/lieff/minimp3) (CC0), built to WebAssembly by [minimp3-wasm](https://github.com/bashi/minimp3-wasm) 0.1.0 (Apache-2.0), vendored in `minimp3/`: every one of nL's 108, MPEG-2 at 22.05 and 24 kHz among them, in about a second.

## Placements

`placements` reads the eight tables Raw Front's IN-89 plan names, each `cod2_zom_<table>.csv` with a header row and lines ending in CRLF, as nL's export holds them, and writes them as Luau modules of the server's alone. Raw Front 0.17 gives a mod no call to read a data file, and a layer's `.jsonc` files are client files, sent to every player who joins. So the gametype's `require("placements")` finds the module of the map played, in the map's layer, and `require("rotation")` the rotation, at the mod's root; no client is sent a `.server.luau`. The two names are the converter's: a hand-written module named `placements` or `rotation` would clash with them. nL keeps every number as an integer of thousandths (`int(origin * 1000)`), its lengths in inches: they come out in metres and Raw Front's axes, positions to the millimetre, as the map converter writes markers. A position is where nL stores it: a player's feet when the spot was placed, 0.125 inch over the floor. A turn is the map converter's for a placed model: `yaw` always, `pitch` and `roll` where not 0 (no row has them).

| `kind` | From | Keys |
|---|---|---|
| `hq` | `cod2_zom_hqs` | `position`, `yaw`, `radius` and `height` in metres, `level` (`hqLevel`), left out where the nullable column is empty, for nL's `HQ_defaultCapLevel` |
| `mystery_box` | `cod2_zom_mysterybox`, its map by `mapId`, the rotation's `id` | `position`, `yaw` |
| `surprise_box` | `cod2_zom_surprise` | `position`, `yaw` |
| `waypoint` | `cod2_zom_waypoints_nodes` | `uid`, `position` |
| `edge` | `cod2_zom_waypoints_edges` | `from_uid`, `to_uid`, `type_mask` (bit 0 normal, 1 crouch, 2 prone, 3 ladder, 4 jump, 5 mantle, 6 high jump) |
| `camp_node` | `cod2_zom_waypoints_camp_nodes` | `uid`, `position`, `group` (`groupUid`) |
| `camp_group_stage` | `cod2_zom_waypoints_camp_groups_stages` | `group` (`campGroup`), `stage` |

A map's entries go in this order, each table's in its rows' order. Of an edge's columns nL reads only `typeMask`. Its `type`, `weight` and `selectOrigin` are left out: the editor's `ON DUPLICATE KEY UPDATE` changes only the mask, so they are stale (7,284 weights more than an inch off today's distance between the nodes, about 2,400 types against the mask). The mod's A* takes an edge's length from its waypoints' positions, as nL's does. The tables' row ids are left out: only waypoints' and camp nodes' `uid`s are named by other rows. So is the rotation's `lastPlayedTimestamp`, the export's moment and not the mod's.

A map not in `~/Dev/nl-cod2-library/src/iwds` is skipped, its rows of every table with it, with one warning naming them: seven off-turn rotation rows, three of them with mystery boxes and two with waypoints, and the waypoints of three maps with no rotation row (mp_boty, mp_starter, mp_thoringham). A mystery box whose `mapId` no rotation row has is skipped with a warning too. A line whose column count is not its header's fails the run, naming its table and line. Every library map gets a module, `return {}` for the 10 with no rows, so `require("placements")` finds one on any map. A library map the run does not convert gets none, and its rows, its rotation row among them, are skipped, so the mod never picks a map it lacks, with one warning naming every such map and counting their rows: `all` converts the maps its `convert.jsonc` lists, `placements` every library map, or those `--maps` names. A name `--maps` gives that is not in the library is warned of. The biggest, mp_forestcamp's (713 waypoints, 2,475 edges), is 3,281 lines and 215 KB, and loads as a module; all 82 are 6.7 MB.

## Raw Front 0.17's sky lookup

The import checks a map's `sky.image` against the skies built at the mod's root, so the sky must be `skies/<map>`. But 0.17's tools look for the sky only in the map's folder and in stock when they draw the map: the import's pictures from above and `rawfront-tools screenshot`. So the sky is built twice, the second copy at `maps/<map>/skies/<map>`, where the map's folder holds `skies/<map>.sky`. The game finds the map's copy first. A copy in the map's folder alone fails the check; one in the mod's `skies/` alone fails the pictures from above.

## What is lost

- **Ladders and ledges on parts.** A prop's faces cannot be `tools/ladder` or `tools/no_mantle`, so a part's clips are plain: anything on a moving brush model is mantled over and no ladder there is climbed.
- **Ambient light on props and characters.** The ambient glow is the world's and its parts' own: props, players and zombies get only the lamps', the sun's and the sky's light, so in a map lit mostly by its ambient (mp_throne) they are darker than in CoD2.
- **mp_eden's spawns** stay dark: its lightmaps' darkest 5 % are near black, so its floor is too, and the far reach of its 16 lamps in CoD2 is lost.
- **Spot lights.** A `light` aimed at a `target` (mp_egyptbase, mp_sx, mp_forestcamp, mp_ufo) is a point lamp, lighting all ways, though Raw Front 0.17 has spot lamps (`outer_cone_degrees`): their cones are written into the key's name (`"fov_outer 140": "140"`) or left out, so the converter does not read them.
- **Patch surfaces.** Patch triangles carry no material, so bullets hit them as the surface default.
- **Vertex-faded blend layers and decals**, which are not drawn. Raw Front 0.17 reads a glTF's vertex colours only as the weights of a layered material's layers, never as alpha. Layered materials could draw CoD2's faded layers, by finding each layer's triangles in the surface under it; of the 82 maps of nl-cod2-library only mp_throne's `v_woodfloor01dec` fades.
- **Weapons on the floor** (`weapon_*`) and other entities the game spawns from script.
- **Turrets and binoculars:** Raw Front 0.17 has neither, so a turret (`weaponClass` turret: the 30cal's and mg42's mounts) and `binoculars_mp` write nothing and are warned of. A weapon left out, so or by a failed convert, has what an earlier run wrote of it removed, `content/weapons/<weapon>/` and `nl-infected/weapons/<weapon>/`; a convert goes into a folder of its own first, swapped in once it succeeds.
- **Bullet impacts.** Raw Front 0.17 reads a bullet's impact effects, `effects/impact_<surface>`, from stock alone, so a mod cannot replace them: `weapon` converts none of `fx/iw_impacts.csv`'s bullet rows. `effect` converts any of them, as `fx/impacts/flesh_hit`, for the mod to play.
- **A map's effects.** nL's maps place none in the map: eight play theirs from their script (`RegisterLoopCallback(…, ::QueuePlayFx, …)` in `~/Dev/nl-cod2-library/src/scripts`), four effects in all: `fx/fire/tank_fire_engine`, `fx/props/barrel_fire2`, `fx/smoke/damaged_vehicle_smoke` and `fx/misc/spotlight_decoytown`. `effect` converts them; playing them is the map's Luau.
- **What a projectile does by surface.** CoD2 bounces a grenade by each surface's `parallel<Surface>Bounce` and plays the burst's effect and sound by the surface it bursts on; Raw Front 0.17 has one bounce scale and one `burst_effect`, so both are the default surface's.
- **A rocket's trail** is its `projTrailEffect` played once as it leaves, for its emitter's life (2 s for nL's rockets), and its light lives 30 s, Raw Front's longest flight, not until it bursts.
- **Effect keys Raw Front 0.17 has no place for**, each warned of, once an effect: an element shown only from afar (`spawnRange` from more than 0, flesh_hit's distant spray) is left out, as Raw Front draws every element at every distance; `spawnRange`'s and `cullrange`'s distances, `frustumCull`, `acceleration`, `wind`, `useBBox`, an FxRunner's or a Light's `origin`, an FxRunner's random turn, `deathfx`, Clouds and camera shakes, and more than 4 materials an element. A colour's scale is left out unwarned, as fxview leaves it out.
- **CoD2's hip hold.** Raw Front 0.17 holds every weapon by its right hand's grip at one place before the eye, and has no key to move it per weapon. CoD2's idle holds the MP40 about 8 cm lower, 7 cm further left and 14 cm further away, and the Beretta 12 cm further left. So at the hip the gun sits higher, closer and further right than in CoD2, the MP40's stock reaching out to the right edge. Aimed, it is where CoD2 has it.
- **Bringing the sights up and down.** `adsUpAnim` and `adsDownAnim` are left out: Raw Front holds a weapon at the hip where it holds every weapon, not where CoD2's viewmodel does, so an animation from CoD2's hip would not end at Raw Front's eye. Raw Front moves the weapon to the eye and back itself.
- **CoD2's first-person arms in screenshots of an item.** `rawfront-tools screenshot <item> --person first` shows Raw Front's mannequin arms; a player sees the skin's hands once the mod gives them with `set_arms_model`.
- **Weapon keys Raw Front has no place for**: AI ranges, the weapon's place on screen by stance (`standMove*`, `duckedOfs*`, `prone*`), aim assist, reticles and rumble, among others, each warned of.
- **The quick and alternative clips** (`quick*`, `alt*`).

## Raw Front 0.17's convert

`rawfront-tools convert` misplaces the vertices of a weapon mesh skinned to a joint below the weapon's joint: the MP40's magazine and bolt came out at its muzzle and above it. A part's mesh hanging from its joint, unskinned, comes out right, so the converter writes the parts so. A surface weighed on several of a gun's bones is still skinned, and would come out wrong.
