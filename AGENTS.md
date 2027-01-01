# Build and test

Run from the repository root. The build fails if libcod does not compile. Build against a local Docker context, never a remote one: `desktop-linux` is Docker Desktop's; if yours has another name (`docker context ls`), use that.

```bash
docker --context desktop-linux build --platform linux/amd64 -f server/Dockerfile --build-arg cod2_patch=3 --build-arg mysql_variant=1 -t cod2-server:local .
```

# server

The image builds [zk_libcod](https://github.com/ibuddieat/zk_libcod) at the commit in `server/UPSTREAM`, applies `server/hooks.patch`, copies in `server/extra/`, and compiles it all with upstream's `doit.sh`.

- Put new code in `server/extra/`. Register GSC functions and methods in `server/extra/nl_functions.cpp`.
- Include upstream headers from `extra/` as `"../name.hpp"`: upstream's `doit.sh` adds no include path for them.
- Change `hooks.patch` only when upstream has no hook for it.
- `server/dev.sh` checks out upstream with the patch and `extra/` into `server/zk_libcod/` for editing. After editing upstream files there, regenerate the patch: `git -C server/zk_libcod diff > server/hooks.patch`.
- To update upstream, change `server/UPSTREAM`, rerun `dev.sh`, and fix the patch if it no longer applies.

`server/FUNCTIONS.md` should list only the *current* function signatures. Update it when a function signature is added, changed, or removed.

# tools

The tools are tested but can still have bugs or missing parts. If one gets in your way while you work on something else, fix it when the fix is small. Otherwise, suggest the fix.

`tools/fxview/` previews `.efx` effects without the game: `node tools/fxview/fxview.js render <efx>` writes a contact sheet to look at, `view` an interactive page, `info` the element list. See `tools/fxview/README.md`.

`tools/menuview/` previews `.menu` files without the game: `node tools/menuview/menuview.js render <menu>` writes a screenshot to look at, `view` an interactive page, `info` the items and their boxes. See `tools/menuview/README.md`.

`tools/mapview/` draws maps (`.map`, `.d3dbsp`, a map's `.iwd` or a stock name) without the game: `node tools/mapview/mapview.js render <map> --at mp_tdm_spawn` writes a screenshot to look at, `view` an interactive page, `info` the entities and materials. See `tools/mapview/README.md`. It draws effects with fxview's `bundle.js`, `sim.js` and `quads.js`; fxview never imports mapview.

`tools/modelview/` shows xmodels and their animations without the game: `node tools/modelview/modelview.js render <model | weapon>` writes a contact sheet to look at, `view` an interactive page, `info` the bones, materials and animations. A weapon such as `mp40_mp` shows its viewmodel in first person and a player holding it in third (`--person third`). It builds rigs and animations with mapview's `bundle.js`, and draws them with mapview's `skin.js`, `packed.js` and `shader.js`; mapview never imports modelview. See `tools/modelview/README.md`.

`tools/mapcompile/` compiles a `.map` into a map `.iwd` with the Mod Tools under wine in Docker: `tools/mapcompile/mapcompile.sh <file.map> [-o out.iwd] [--fast]`; `--fast` makes lighting about 7× quicker but rougher, for test builds. See `tools/mapcompile/README.md`.

`tools/mapdecompile/` turns a `.d3dbsp` back into a `.map`: `node tools/mapdecompile/mapdecompile.js <d3dbsp | iwd | mp_name> [-o out.map]`. See `tools/mapdecompile/README.md`.

`tools/modelimport/` imports glTF, GLB and FBX models into CoD2 xmodels with the Mod Tools' converter: `node tools/modelimport/modelimport.js <model> [-o out-dir]`. Check the result with modelview. It runs the converter in the image built from mapcompile's Dockerfile; mapcompile never uses modelimport. See `tools/modelimport/README.md`.

`tools/rawfrontexport/` converts CoD2 assets into Raw Front's (IN-89, NL Infected): `node tools/rawfrontexport/rawfrontexport.js <map|model|character|weapon|effect|sound|image> <name> --out <repo>`, nL's tables exported as CSV with `placements <folder> --out <repo>`, or `all <repo>/convert.jsonc`, writes sources into `<repo>/content/` and the mod's own files into `<repo>/nl-infected/`, for `rawfront-tools import content --out nl-infected`; `weapon` and `all` take `--tools <rawfront-tools>`, the published tools, never a dev checkout's. It reads with mapview's and shared's readers. Test with `node --test tools/rawfrontexport/*.test.js`. See `tools/rawfrontexport/README.md`.

`tools/navmesh/` bakes navmeshes for bots in the server image: `node tools/navmesh/navmesh.js bake <map>` writes `<map>.nav`, `render` a screenshot of it over the map, `view` an interactive page, `info` the parts bots cannot reach or leave, which need manual links in `<map>.links`. The baker is `server/extra/navmesh_bake.cpp`, the pathfinding `server/extra/navmesh.cpp`; after changing the `.nav` format, raise its version there and in `tools/navmesh/nav.js`. It draws with mapview through an add-on; mapview never imports navmesh. See `tools/navmesh/README.md`.

`tools/shared/` holds what the tools share: the asset search over iwds and folders, the `.d3dbsp` reader, the `.efx` reader and its normalizer (`efx-parse.js`, `efx-normalize.js`, which fxview and rawfrontexport share), brush faces from planes, material, font, xmodel, IWI (with its wavelet formats, GPLv3) and PNG codecs, the module inliner and three.js data URL for their file:// pages, and drawing game text and material images on a page's canvas.

fxview, menuview, modelview, mapview, mapcompile, mapdecompile, modelimport and navmesh write to `out/<tool>/` (git-ignored) unless `-o` is given; that is scratch.

Before/after screenshots of a change go on the `pr-assets` branch, which PRs embed images from. Check it out once with `git worktree add ~/cod2-server-pr-assets pr-assets`, then follow its `README.md`.

# stacks

Pushing changes under `stacks/<name>/` to `master` deploys that stack to production. Each stack has a small `deploy-<name>.yml` workflow that calls the shared `deploy-stack.yml`. Config names end with `${CONFIG_HASH}`, a hash of every file in the stack folder except `compose.yml`, so editing a config file is enough to roll it out. After deploying, the workflow removes the stack's old configs. Image digests stay pinned unless the image changes (`--resolve-image changed`).
