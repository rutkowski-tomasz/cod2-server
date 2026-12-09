-- A throwaway gametype: reads the map's placements and the rotation, and prints what it found.
local placements = require("placements")
local rotation = require("rotation")
local hq_count = 0
for _, entry in placements do
	if entry.kind == "hq" then
		hq_count += 1
	end
end
print(`probe: {hq_count} hq of {#placements} placements, first at {placements[1].position[1]}, rotation of {#rotation} maps`)
