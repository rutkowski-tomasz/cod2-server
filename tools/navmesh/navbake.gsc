// Gametype navmesh.js runs a map with: bakes its navmesh and quits
main()
{
	level.callbackStartGameType = ::none;
	level.callbackPlayerConnect = ::none;
	level.callbackPlayerDisconnect = ::none;
	level.callbackPlayerDamage = ::none;
	level.callbackPlayerKilled = ::none;
	level thread bake();
}

none(a, b, c, d, e, f, g, h, i, j, k)
{
}

bake()
{
	allowed = strTok(getCvar("navbake_objects"), ",");
	entities = getEntArray();
	for (i = 0; i < entities.size; i += 1)
		if (isDefined(entities[i].script_gameobjectname) && !isAllowed(entities[i].script_gameobjectname, allowed))
			entities[i] delete();

	wait 0.5; // Entities settle in the first frames
	navmeshBake("navmesh/" + getCvar("mapname"));
	executeCommand("quit");
}

isAllowed(name, allowed)
{
	for (i = 0; i < allowed.size; i += 1)
		if (allowed[i] == name)
			return true;

	return false;
}
