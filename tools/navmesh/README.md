# navmesh

Finds where a player can stand, walk, crouch, crawl, climb, jump, mantle and drop on a map, so bots find their way without hand-placed waypoints. The server bakes it: it flood-fills the map from its spawns with the game's own player hull, and tries every ladder, jump, mantle and drop with the game's own movement code. So there is nothing to set up per map, except links for what the game's movement can't tell, such as teleporters and lifts.

```bash
node tools/navmesh/navmesh.js bake   mp_harbor                 # writes out/navmesh/mp_harbor.nav
node tools/navmesh/navmesh.js info   mp_harbor
node tools/navmesh/navmesh.js view   mp_harbor --open
node tools/navmesh/navmesh.js render mp_harbor --top --cut 240
```

`bake` runs the map in the server's Docker image, without a network, with the stock iwds from `~/Dev/cod2-binaries` (`COD2_BINARIES` for another folder). It takes 5–70 seconds a map. `view` and `render` take mapview's options, and need its `bun install`, see [mapview](../mapview/README.md).

## Setting up a map

1. `bake <map> -o <folder of the mod>`.
2. `info <map> -o <folder>`: lists the parts of the mesh a bot can't walk to from the main part, or can't come back from, with a point in each. Many are fine, such as a roof one only drops from.
3. `view` or `render` it, and look at the parts that should be connected: green is standing, blue crouching, purple prone, and the arcs are links, manual ones in red.
4. Write what is missing into `<map>.links` next to the `.nav`, and bake again when a link leads to a place the bake had not reached. Otherwise the links work without a new bake.

## Manual links

`<map>.links` has a link per line: a type, where it starts, where it ends, then options. `//` starts a comment.

```
// teleporter behind the bar
walk 433 -163 8  976 -728 16 cost=0
// plank between the roofs, both ways
walk 120 40 256  300 40 256 both
// down the shaft of a lift, with a cost that keeps bots from using it as a shortcut
crouch 36 -1320 8  92 -1236 -56 cost=3000
```

- Types: `walk`, `crouch`, `prone`, `ladder`, `jump`, `mantle`, or a number for one of the mod's own (64 and up).
- `both`: also the way back.
- `cost=N`: how far it counts for, in units a player would run; comes from its length and type when omitted.

A script can add and remove links while the map runs, for a door or a bridge: `navmeshAddLink` and `navmeshRemoveLink`.

## Using it in a mod

```
isLoaded = navmeshLoad("navmeshes/" + getCvar("mapname"));
if (isDefined(isLoaded) && isLoaded)
	path = navmeshFindPath(bot.origin, target.origin);
```

A mantle can end in a place too low to stand in, such as a vent. The player can't move there before it crouches, so take a bot up at the height of the next point as arrived, even when it is some 20 units off. The point after that has the stance.

A bot that arrives crouched or prone at a ladder, jump or mantle has to stand up first, and may have room for it only right at that point. Keep it there until it stands.

The steepest stairs are a mantle as well. They take a jump for every few steps, so release the jump key each time the bot lands.

[FUNCTIONS.md](../../server/FUNCTIONS.md#navmesh) lists the functions. The files are read from fs_game like any other, loose or in an iwd.

## What the bake sees

- The map as it stands after half a second: doors, lifts and other brush models where they start. A script link opens a way that appears later, but nothing closes one that a moving part blocks: bots run into it. Keep a map whose main ways close on hand-placed waypoints.
- Only the objects of the gametypes in `--objects` (`script_gameobjectname`, `tdm` unless given). List those the mod keeps: with the wrong ones bots run into crates the bake did not see, or around crates that are not there.
- A map from `nl-cod2-library` without its own script, which needs its mod. If the script changes the map at start, call `navmeshBake` from the mod instead, once the map is ready.
- Drops that don't hurt, by the `bg_fallDamageMinHeight` of the server it bakes on. Long slides count too, as the game may hurt at their end.
- Floor at least a few units wide under the middle of the player. A ledge one can only pass pressed against its wall is left out.
- Links that work from a run and from a few units aside, so bots rarely miss them. A trick jump that needs exact aim is left out; add it by hand if bots should try it.
