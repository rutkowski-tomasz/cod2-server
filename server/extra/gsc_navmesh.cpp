#include "nl.hpp"
#include "navmesh_bake.hpp"

using namespace std;

extern customStringIndex_t custom_scr_const;

static NavMesh navMesh;
static int navMeshServerId;

// The mesh belongs to the level it was loaded in
static NavMesh *GetNavMesh()
{
	return navMesh.polygons.empty() || navMeshServerId != sv_serverId_value ? NULL : &navMesh;
}

static NavMesh *GetNavMeshOrFail(const char *function)
{
	NavMesh *mesh = GetNavMesh();
	if ( !mesh )
	{
		stackError("%s() no navmesh is loaded", function);
		stackPushUndefined();
	}
	return mesh;
}

static bool ReadFile(const string &path, string *data)
{
	fileHandle_t file = 0;
	int length = FS_FOpenFileByMode((char *)path.c_str(), &file, FS_READ);
	if ( !file )
		return false;

	data->resize(length);
	if ( length > 0 )
		FS_Read(&(*data)[0], length, file);
	FS_FCloseFile(file);
	return true;
}

static vector<NavLink> ReadLinks(const string &name)
{
	vector<NavLink> links;
	string text, path = name + ".links";
	if ( ReadFile(path, &text) )
	{
		int badLine = navMesh.readLinks(text, &links);
		if ( badLine )
			Com_Printf("navmesh: %s stops at line %i, which is not a link\n", path.c_str(), badLine);
	}
	return links;
}

static NavVec GetVector(int param)
{
	vec3_t value;
	Scr_GetVector(param, value);
	return NavVec(value);
}

static void PushVectorKey(const NavVec &value, unsigned int key)
{
	vec3_t vector = { value.x, value.y, value.z };
	Scr_AddVector(vector);
	Scr_AddArrayStringIndexed(key);
}

void gsc_navmesh_bake()
{
	string name = Scr_GetString(0);
	vector<NavVec> seeds;
	for ( auto &link : ReadLinks(name) )
	{
		seeds.push_back(link.from);
		seeds.push_back(link.to);
	}

	NavMesh baked;
	if ( !BakeNavMesh(seeds, &baked) )
	{
		stackError("gsc_navmesh_bake() found no floor to start from");
		stackPushUndefined();
		return;
	}

	string data = baked.write(), path = name + ".nav";
	fileHandle_t file = FS_FOpenFileWrite(path.c_str());
	if ( !file )
	{
		stackError("gsc_navmesh_bake() could not write %s", path.c_str());
		stackPushUndefined();
		return;
	}
	FS_Write(data.data(), data.size(), file);
	FS_FCloseFile(file);
	stackPushBool(qtrue);
}

void gsc_navmesh_load()
{
	string name = Scr_GetString(0), data;
	navMesh.polygons.clear();
	if ( !ReadFile(name + ".nav", &data) )
	{
		stackPushBool(qfalse);
		return;
	}

	if ( !navMesh.read(data) )
	{
		navMesh.polygons.clear();
		stackError("gsc_navmesh_load() %s.nav is damaged or from another version, bake it again", name.c_str());
		stackPushUndefined();
		return;
	}

	navMeshServerId = sv_serverId_value;
	for ( auto &link : ReadLinks(name) )
		if ( !navMesh.addLink(link) )
			Com_Printf("navmesh: no floor near the link from %.0f %.0f %.0f to %.0f %.0f %.0f\n", link.from.x, link.from.y, link.from.z, link.to.x, link.to.y, link.to.z);
	stackPushBool(qtrue);
}

void gsc_navmesh_find_path()
{
	NavMesh *mesh = GetNavMeshOrFail("gsc_navmesh_find_path");
	if ( !mesh )
		return;

	int skipTypes = Scr_GetNumParam() > 2 ? Scr_GetInt(2) : 0;
	vector<NavPoint> points;
	if ( !mesh->findPath(GetVector(0), GetVector(1), skipTypes, &points, NULL) )
	{
		stackPushUndefined();
		return;
	}

	Scr_MakeArray();
	for ( auto &point : points )
	{
		Scr_MakeArray();
		PushVectorKey(point.origin, custom_scr_const.origin);
		Scr_AddInt(point.type);
		Scr_AddArrayStringIndexed(custom_scr_const.type);
		Scr_AddArray();
	}
}

void gsc_navmesh_get_path_cost()
{
	NavMesh *mesh = GetNavMeshOrFail("gsc_navmesh_get_path_cost");
	if ( !mesh )
		return;

	int skipTypes = Scr_GetNumParam() > 2 ? Scr_GetInt(2) : 0;
	float cost;
	if ( mesh->findPath(GetVector(0), GetVector(1), skipTypes, NULL, &cost) )
		Scr_AddFloat(cost);
	else
		stackPushUndefined();
}

void gsc_navmesh_find_closest_point()
{
	NavMesh *mesh = GetNavMeshOrFail("gsc_navmesh_find_closest_point");
	if ( !mesh )
		return;

	NavVec closest;
	int polygon = mesh->findPolygon(GetVector(0), &closest);
	if ( polygon < 0 )
	{
		stackPushUndefined();
		return;
	}

	Scr_MakeArray();
	PushVectorKey(closest, custom_scr_const.origin);
	Scr_AddInt(mesh->polygons[polygon].type);
	Scr_AddArrayStringIndexed(custom_scr_const.type);
}

void gsc_navmesh_add_link()
{
	NavMesh *mesh = GetNavMeshOrFail("gsc_navmesh_add_link");
	if ( !mesh )
		return;

	NavLink link;
	link.from = link.takeoff = GetVector(0);
	link.to = GetVector(1);
	link.type = Scr_GetInt(2);
	link.cost = Scr_GetNumParam() > 3 ? Scr_GetFloat(3) : -1;
	if ( link.type <= 0 || !mesh->addLink(link) )
	{
		stackError("gsc_navmesh_add_link() the type is not above 0 or an end is far from the mesh");
		stackPushUndefined();
		return;
	}
	stackPushInt(mesh->addedLinks.size() - 1);
}

void gsc_navmesh_remove_link()
{
	NavMesh *mesh = GetNavMeshOrFail("gsc_navmesh_remove_link");
	if ( mesh )
		stackPushBool((qboolean)mesh->removeAddedLink(Scr_GetInt(0)));
}

void gsc_navmesh_get_links()
{
	NavMesh *mesh = GetNavMeshOrFail("gsc_navmesh_get_links");
	if ( !mesh )
		return;

	Scr_MakeArray();
	for ( int added = 0; added < 2; added++ )
	{
		for ( auto &link : added ? mesh->addedLinks : mesh->links )
		{
			if ( !link.type )
				continue;

			Scr_MakeArray();
			PushVectorKey(link.takeoff, custom_scr_const.start);
			PushVectorKey(link.to, custom_scr_const.end);
			Scr_AddInt(link.types());
			Scr_AddArrayStringIndexed(custom_scr_const.type);
			Scr_AddFloat(link.cost);
			Scr_AddArrayStringIndexed(custom_scr_const.cost);
			Scr_AddArray();
		}
	}
}

// The origin of a trigger made from a brush is 0 0 0
void gsc_entity_getcenter(scr_entref_t ref)
{
	const gentity_t *ent = &g_entities[ref.entnum];
	vec3_t center;
	for ( int i = 0; i < 3; i++ )
		center[i] = (ent->r.absmin[i] + ent->r.absmax[i]) / 2;
	Scr_AddVector(center);
}
