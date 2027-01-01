# Utils

- `hashHex = sha256(input, [iterations])` - Returns deterministic SHA-256 as a lowercase 64-character hex string. `iterations` is optional and defaults to `1`; when `iterations > 1`, each additional round hashes the previous 64-char hex output. Supports account hashing flows like `sha256(saltHex + password + pepper, iterations)`.
- `usage = getScriptVariableUsage()` - Returns how full the engine's script pools are, counted before the returned array is built: `used` and `total` script variable slots (one list shared by objects, fields, array entries and locals of waiting threads; running out stops the map with "exceeded maximum number of script variables"), of the used ones `objects`, and of those `threads`, `structs`, `arrays` and `entities`; `memoryBuckets` and `memoryBucketsTotal` 16-byte buckets of the memory tree that holds script strings, vectors and the stacks of waiting threads, and its `memoryAllocations`.
- `result = collapseColors(string)`
- `result = stripColors(string)`
- `messages = takePrintedMessages()` - Returns the `iPrintln` and `iPrintlnBold` messages sent since the last call, oldest first, and forgets them; only the latest 256 are kept. Each is an array with `client` (the receiving player's entity number; undefined when sent to everyone), `bold` (`1` for `iPrintlnBold`) and `text`, as the game sends it: a run of plain text starts with `\x15`, a localized string is its key, and `\x14` and `\x16` mark its other parts. Messages to bots are kept too.

# Sounds

- `sounds = takePlayedSounds()` - Returns the sounds `playSound`, `playSoundAsMaster` and `playLocalSound` played since the last call, oldest first, and forgets them; only the latest 256 are kept. Each is an array with `alias` and either `origin` (where the entity was, for `playSound` and `playSoundAsMaster`) or `client` (the receiving player's entity number, for `playLocalSound`). `playSound`, `playSoundAsMaster` and `playLocalSound` are wrapped to keep them.
- `sounds = getLoopSounds()` - Returns the looping sounds entities play now, set by `playLoopSound`: an array with `entity` (its number), `alias` and `origin` for each.
- `alias = getAmbientSound()` - Returns the alias `ambientPlay` plays now; `""` when none does.

# Animations

- `name = player getLegsAnimation()` - Returns the name of the player animation the legs play, such as `pb_stand_alert`; returns `""` for an index outside the animation list, and `undefined` if the entity is not a player.
- `name = player getTorsoAnimation()` - Returns the name of the player animation the torso plays, as `getLegsAnimation`.

# Weapons

- `oldScale = player setReloadSpeedScale(scale)` - Makes this player's reloads `scale` times faster (`2` takes half the time); `1` is normal speed and the default on connect. Returns the previous scale; returns `undefined` if the entity is not a player or `scale` is not above `0`. The client still plays the reload animation at normal speed, so it can be cut short.
- `slotId = player getCurrentSlotId()` - Returns current slot ID (0=none, 1=primary, 2=primaryb); returns `undefined` if the entity is not a player.
- `weaponId = player getCurrentWeaponId()` - Returns current weapon ID; returns `undefined` if the entity is not a player.
- `weaponId = player getWeaponIdInSlotId(slotId)` - Returns weapon ID in slot (may be `0` if empty); returns `undefined` if the entity is not a player, the arg is wrong type, or the slot ID is invalid.
- `clip = player getSlotIdClipAmmo(slotId)` - Returns clip ammo for the weapon in the slot; returns `0` if slot is invalid, empty, or has no clip; returns `undefined` if the entity is not a player or the arg is wrong type.
- `ammo = player getSlotIdAmmo(slotId)` - Returns ammo for the weapon in the slot (clip-only weapons return clip ammo); returns `0` if slot is invalid, empty, or has no ammo type; returns `undefined` if the entity is not a player or the arg is wrong type.
- `clip = player getWeaponIdClipAmmo(weaponId)` - Returns clip ammo for weapon ID; returns `0` if the weapon has no clip; returns `undefined` if the entity is not a player, the arg is wrong type, or the weapon ID is invalid.
- `ammo = player getWeaponIdAmmo(weaponId)` - Returns ammo for weapon ID (clip-only weapons return clip ammo); returns `0` if the weapon has no ammo type; returns `undefined` if the entity is not a player, the arg is wrong type, or the weapon ID is invalid.
- `isSuccess = player setWeaponIdInSlotId(slotId, weaponId)` - Returns `true` on success, `false` if slot is invalid, player is not active, or weapon ID is invalid (non-zero); returns `undefined` if the entity is not a player or args are wrong type.
- `isSuccess = player setSlotIdClipAmmo(slotId, clipAmmo)` - Returns `true` on success (clamps to valid range), `false` if slot is invalid, player is not active, slot is empty, or weapon has no clip; returns `undefined` if the entity is not a player or args are wrong type.
- `isSuccess = player setSlotIdAmmo(slotId, ammo)` - Returns `true` on success (clamps to valid range), `false` if slot is invalid, player is not active, slot is empty, or weapon has no ammo type; returns `undefined` if the entity is not a player or args are wrong type.
- `isSuccess = player setWeaponIdClipAmmo(weaponId, clipAmmo)` - Returns `true` on success (clamps to valid range), `false` if weapon ID is invalid, player is not active, or weapon has no clip; returns `undefined` if the entity is not a player or args are wrong type.
- `isSuccess = player setWeaponIdAmmo(weaponId, ammo)` - Returns `true` on success (clamps to valid range), `false` if weapon ID is invalid, player is not active, or weapon has no ammo type; returns `undefined` if the entity is not a player or args are wrong type.
- `weaponId = weaponNameToId(weaponName)` - Returns weapon ID (often `0` if not found); returns `undefined` if the arg is wrong type or missing.
- `clipSize = getWeaponIdClipAmmoSize(weaponId)` - Returns clip size for weapon ID; returns `0` if the weapon has no clip; returns `undefined` if the arg is wrong type or the weapon ID is invalid.
- `ammoSize = getWeaponIdAmmoSize(weaponId)` - Returns max ammo for weapon ID (clip-only weapons return clip size); returns `0` if the weapon has no ammo type; returns `undefined` if the arg is wrong type or the weapon ID is invalid.
- `startAmmo = getWeaponIdAmmoStartSize(weaponId)` - Returns starting ammo for weapon ID; returns `undefined` if the arg is wrong type or the weapon ID is invalid.

# Graph

- `graphId = graphCreate([persist], [nodeCapacity])` - Returns new graph ID; `nodeCapacity` is NOT a hard limit.
- `isSuccess = graphRemove(graphId)` - Returns `true` on success; returns `undefined` if graph does not exist.
- `isSuccess = graphRemoveAll()` - Returns `true`.
- `nodeId = graphAddNode(graphId, origin, [type], [nodeId])` - Returns node ID; returns `undefined` if graph does not exist, node ID already exists, or (FSA) graph hit max nodes.
- `properties = graphGetNodeProperties(graphId, nodeId)` - Returns array with `origin` and `type`; returns `undefined` if graph or node does not exist.
- `origin = graphGetNodeOrigin(graphId, nodeId)` - Returns node origin; returns `undefined` if graph or node does not exist.
- `isSuccess = graphSetNodeOrigin(graphId, nodeId, origin)` - Returns `true` and resets the cost of every edge to and from the node to the edge's 3D length, overwriting custom costs; returns `undefined` if graph or node does not exist.
- `isSuccess = graphSetNodeType(graphId, nodeId, type)` - Returns `true`; returns `undefined` if graph or node does not exist.
- `nodeIds = graphGetNodeIdsAccessibleFrom(graphId, nodeId)` - Returns array of node IDs that the node has an edge to; returns `undefined` if graph or node does not exist.
- `nodeIds = graphGetNodeIdsAccessibleTo(graphId, nodeId)` - Returns array of node IDs that have an edge to the node; returns `undefined` if graph or node does not exist.
- `nodeIds = graphGetAllNodes(graphId, [origin], [maxDistSq])` - Returns array of node IDs; if `origin` is given, only nodes whose squared distance to it is at most `maxDistSq` (no limit if `maxDistSq` is omitted); returns `undefined` if graph does not exist.
- `isSuccess = graphRemoveNode(graphId, nodeId)` - Returns `true` if removed, `false` if node not found; returns `undefined` if graph does not exist.
- `isSuccess = graphAddEdge(graphId, fromNodeId, toNodeId, [type], [cost])` - Returns `true` on success; returns `undefined` if graph does not exist, start/end missing, edge already exists, start=end, or (FSA) start node hit max edges.
- `properties = graphGetEdgeProperties(graphId, fromNodeId, toNodeId)` - Returns array with `start`, `end`, `type`, `cost`; returns `undefined` if graph/start/end/edge not found.
- `edges = graphGetAllEdges(graphId)` - Returns array of edges, each an array with `start`, `end`, `type`, `cost`; returns `undefined` if graph does not exist.
- `isSuccess = graphSetEdgeType(graphId, fromNodeId, toNodeId, type)` - Returns `true` if updated, `false` if edge not found; returns `undefined` if graph/start/end not found.
- `type = graphGetEdgeType(graphId, fromNodeId, toNodeId)` - Returns edge type; returns `undefined` if graph/start/end/edge not found.
- `isSuccess = graphRemoveEdge(graphId, fromNodeId, toNodeId)` - Returns `true` if removed, `false` if edge not found; returns `undefined` if graph/start/end not found or (FSA) start has no edges.
- `path = graphFindPath(graphId, startNodeId, endNodeId, [skipNodeIds], [skipNodeTypes], [skipEdgeTypes])` - Returns array of node IDs (includes `start`) if path found; returns `undefined` if graph is missing, nodes invalid, skip list invalid, or no path found.
- `isSuccess = graphPrecomputePathsToNode(graphId, nodeId, [skipNodeTypes], [skipEdgeTypes])` - Returns `true` on success; returns `undefined` if graph missing, no nodes, goal missing, or precompute failed.
- `nodeId = graphFindClosestNode(graphId, origin, [contentMask])` - Returns closest node ID; if `contentMask` is provided, only nodes with an unobstructed trace to `origin` using that mask are considered; returns `undefined` if graph missing, has no nodes, or no node passes the mask trace.
- `edgeInfo = graphFindClosestEdge(graphId, origin)` - Returns array with `start`, `end`, `origin` (closest point), `cost`, `type`; returns `undefined` if graph missing, has <2 nodes, or has no edges.

# Navmesh

Where a player can stand and move on a map, found by the server itself, see [tools/navmesh](../tools/navmesh/README.md). Path types are bits: 1 walk (also off a ledge), 2 crouch, 4 prone, 8 ladder, 16 jump, 32 mantle; 64 and up are free for the mod's own links. `skipTypes` is a sum of the types a path may not use. All but `navmeshBake` and `navmeshLoad` return `undefined` if no navmesh is loaded.

- `isSuccess = navmeshBake(name)` - Bakes the map as it is now and writes `<name>.nav` under fs_game in fs_homepath; the server stands still until done, up to about a minute. Starts from the spawns and the ends of the links in `<name>.links`. Does not load it. Returns `true`; returns `undefined` if there is no floor to start from or the file can't be written.
- `isLoaded = navmeshLoad(name)` - Loads `<name>.nav` and the links in `<name>.links`, if there is one, in place of the navmesh loaded before. It lasts until the level ends. Returns `true`, or `false` if there is no `.nav` file; returns `undefined` if the file is damaged or from another version.
- `path = navmeshFindPath(from, to, [skipTypes])` - Returns the points to go through, each an array with `origin` and the `type` of the way from it to the next point. A jump or mantle may start with a run-up: a point to walk from, then the one to take off at, just past the edge. Ladder and jump or mantle together (24 or 40) mean a takeoff partway up a ladder: climb to its height, then jump while still facing the ladder and steer to the next point in the air. Returns `undefined` if there is no path or an end is over 512 units from the navmesh.
- `cost = navmeshGetPathCost(from, to, [skipTypes])` - Returns the cost of that path, about the units a player would run in the same time; returns `undefined` if there is none.
- `closest = navmeshFindClosestPoint(origin)` - Returns an array with `origin`, the closest point on the navmesh, and `type`, the stance it takes (1, 2 or 4); returns `undefined` if it is over 512 units away.
- `linkId = navmeshAddLink(from, to, type, [cost])` - Adds a one-way link until the level ends or it is removed; `cost` comes from the length and type when omitted. Returns its ID; returns `undefined` if `type` is not above 0 or an end is over 512 units from the navmesh.
- `isSuccess = navmeshRemoveLink(linkId)` - Returns `true` if removed, `false` if there is no such link. Only for links from `navmeshAddLink` and the `.links` file.
- `links = navmeshGetLinks()` - Returns array of all links, found and added, each an array with `start`, `end`, `type`, `cost`.

# Level

- `origin = entity getCenter()` - Returns the middle of the box around the entity, also for triggers and brush models, whose `origin` is often `(0, 0, 0)`.
- `players = getPlayersInRange(origin, [maxDistSq], [filterTeam], [traceContentMask])` - Returns array of players whose player origins are within `maxDistSq` of `origin` when provided; if `maxDistSq` is omitted/undefined, no distance limit is applied. Optional `filterTeam` is an int team ID (0=free, 1=axis, 2=allies, 3=spectator, no filter when omitted/undefined), optional `traceContentMask` is an int content mask for line-of-sight trace to player origin.
- `players = getPlayersInRangeSorted(origin, [maxDistSq], [filterTeam], [traceContentMask])` - Same as `getPlayersInRange`, ordered nearest first.
- `players = getPlayersByViewOriginInRange(origin, [maxDistSq], [filterTeam], [traceContentMask])` - Returns array of players whose view origins are within `maxDistSq` of `origin` when provided; if `maxDistSq` is omitted/undefined, no distance limit is applied. Optional `filterTeam` is an int team ID (0=free, 1=axis, 2=allies, 3=spectator, no filter when omitted/undefined), optional `traceContentMask` is an int content mask for line-of-sight trace to view origin.
- `player = getClosestPlayerInRange(origin, [maxDistSq], [filterTeam], [traceContentMask])` - Returns closest player by player origin within `maxDistSq` of `origin` when provided; if `maxDistSq` is omitted/undefined, no distance limit is applied. Optional `filterTeam` is an int team ID (0=free, 1=axis, 2=allies, 3=spectator, no filter when omitted/undefined), optional `traceContentMask` is an int content mask for line-of-sight trace to player origin; returns `undefined` if none found.
- `player = getClosestPlayerByViewOriginInRange(origin, [maxDistSq], [filterTeam], [traceContentMask])` - Returns closest player by view origin within `maxDistSq` of `origin` when provided; if `maxDistSq` is omitted/undefined, no distance limit is applied. Optional `filterTeam` is an int team ID (0=free, 1=axis, 2=allies, 3=spectator, no filter when omitted/undefined), optional `traceContentMask` is an int content mask for line-of-sight trace to view origin; returns `undefined` if none found.
