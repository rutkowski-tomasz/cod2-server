#include "nl.hpp"
#include "navmesh_bake.hpp"

#include <float.h>
#include <deque>
#include <map>
#include <queue>
#include <unordered_map>
#include <unordered_set>

#pragma GCC optimize("O2")

using namespace std;

// Floor is sampled on a grid of cells with the player's own hull, spreading from the seeds one step at a time.
// Where that spread ends, a simulated player tries to go on with the engine's movement code: what it lands on is
// sampled too, and the way there becomes a link. The cells are then merged into rectangles.

#define CELL_SIZE 6
#define MAX_CELLS 3000000
#define PLAYER_RADIUS 15.0f
#define PLAYER_MASK 0x2810011
#define STEP_HEIGHT 18.0f
#define PRONE_STEP_HEIGHT 10.0f
#define MIN_FLOOR_NORMAL 0.7f
#define MAX_CROSSING_CELLS 8
#define FLOOR_GAP 12.0f // Cells of a column closer than this are the same floor

#define RUN_SPEED 190
#define FRAME_MS 50
#define MAX_FRAMES 100
#define RUN_UP_CELLS 8
#define STAY_FRAMES 8
#define ARRIVE_DISTANCE 10.0f
#define OPENING_REACH 80.0f // Up to where a jump or mantle can lead into an opening
#define OPENING_SPACING 12.0f

#define HEADINGS 8
#define BORDER_SPACING 3 // Cells between the borders tried
#define LINK_GAIN 1.3f   // How much longer the way without a link has to be
#define LINK_GAIN_FLAT 40.0f
#define JUMP_COST 60.0f  // Walking around something small beats climbing over it
#define TRICKY_COST 300.0f // For a link bots miss now and then, so they take it only for want of a better way
#define START_SPREAD 6.0f

#define STANCE_SPREAD 4  // Cells around low places a bot is already down in, which also joins them up
#define MAX_POLYGON_CELLS 48
#define PLANE_TOLERANCE 10.0f

static const int stepX[4] = { 1, 0, -1, 0 };
static const int stepY[4] = { 0, 1, 0, -1 };

struct Cell
{
	int x, y;
	float z;
	int type;    // NAV_WALK, NAV_CROUCH or NAV_PRONE
	int next[4]; // Neighbour a step in each direction reaches, or -1
	int below;   // Next cell of the column
	bool isDrop[4]; // Open air that way
	bool isSteady;  // A player stands there without sliding
	int crossings;  // If not, bits of the directions one can run over it in
	bool isRemoved;
	int polygon;
};

static float TypeHeight(int type)
{
	return type == NAV_PRONE ? 30 : type == NAV_CROUCH ? 50 : 70;
}

// A player in a free client slot, moved by the engine
class SimulatedPlayer
{
public:
	SimulatedPlayer(int clientNum, const NavVec &origin, int stance) : ps(level.clients[clientNum].ps), stance(stance)
	{
		memset(&ps, 0, sizeof(ps));
		ps.pm_type = PM_NORMAL;
		ps.pm_flags = PMF_PLAYER | (stance == NAV_PRONE ? PMF_PRONE : stance == NAV_CROUCH ? PMF_CROUCH : 0);
		ps.clientNum = clientNum;
		ps.commandTime = 1000;
		ps.gravity = 800;
		ps.speed = RUN_SPEED;
		ps.stats[0] = 100;
		ps.groundEntityNum = ENTITYNUM_WORLD;
		ps.holdBreathScale = 1;
		ps.viewHeightTarget = stance == NAV_PRONE ? 11 : stance == NAV_CROUCH ? 40 : 60;
		ps.viewHeightCurrent = ps.viewHeightTarget;
		ps.origin[0] = origin.x;
		ps.origin[1] = origin.y;
		ps.origin[2] = origin.z;
		ps.mins[0] = ps.mins[1] = -PLAYER_RADIUS;
		ps.maxs[0] = ps.maxs[1] = PLAYER_RADIUS;
		ps.maxs[2] = TypeHeight(stance);

		memset(&pm, 0, sizeof(pm));
		pm.ps = &ps;
		pm.tracemask = PLAYER_MASK;
		pm.handler = 1;
		pm.oldcmd.serverTime = ps.commandTime;
	}

	void setVelocity(const NavVec &velocity)
	{
		ps.velocity[0] = velocity.x;
		ps.velocity[1] = velocity.y;
		ps.velocity[2] = velocity.z;
	}

	void move(float pitch, float yaw, int forward, int buttons)
	{
		memset(&pm.cmd, 0, sizeof(pm.cmd));
		pm.cmd.serverTime = ps.commandTime + FRAME_MS;
		pm.cmd.forwardmove = forward;
		pm.cmd.buttons = buttons | (stance == NAV_PRONE ? KEY_MASK_PRONE : stance == NAV_CROUCH ? KEY_MASK_CROUCH : 0);
		pm.cmd.angles[0] = (int)(pitch * 65536 / 360) & 65535;
		pm.cmd.angles[1] = (int)(yaw * 65536 / 360) & 65535;
		Pmove(&pm);
		pm.oldcmd = pm.cmd;
	}

	NavVec origin() const { return NavVec(ps.origin); }
	bool isOnLadder() const { return ps.pm_flags & PMF_LADDER; }
	bool isMantling() const { return ps.pm_flags & PMF_MANTLE; }
	bool isOnGround() const { return ps.groundEntityNum != ENTITYNUM_NONE; }

private:
	playerState_t &ps;
	pmove_t pm;
	int stance;
};

struct Run
{
	NavVec end;
	float time;
	int type;
};

class NavBaker
{
public:
	NavBaker(NavMesh *mesh, int clientNum) : mesh(mesh), clientNum(clientNum) {}

	bool bake(const vector<NavVec> &seeds);

private:
	struct Border
	{
		int cell, heading;
	};

	struct Candidate
	{
		int from, to;
		NavLink link;
		bool isTricky;
		Candidate() : isTricky(false) {}
		bool operator<(const Candidate &o) const { return link.cost > o.link.cost; } // The cheapest is the greatest
	};

	NavMesh *mesh;
	int clientNum; // Slot of the simulated player
	vector<Cell> cells;
	unordered_map<uint64_t, int> columns;
	deque<int> open;
	size_t checkedCells;
	unordered_set<uint64_t> triedBorders;
	vector<Candidate> candidates;
	vector<gentity_t *> deadly;
	vector<int> reached; // By the near search
	unsigned int reachedRound;
	vector<unsigned int> reachedIn;
	float fallLimit;
	int runs;

	static uint64_t columnKey(int x, int y) { return (uint64_t)(uint32_t)x << 32 | (uint32_t)y; }
	NavVec at(int cell) const { return NavVec(cells[cell].x * CELL_SIZE, cells[cell].y * CELL_SIZE, cells[cell].z); }

	NavVec traceHull(trace_t *trace, const NavVec &from, const NavVec &to, float radius, float height) const;
	void findDeadly();
	bool isDeadly(const NavVec &origin) const;
	void addSpawnSeeds(vector<NavVec> *seeds) const;

	int findCell(int x, int y, float z, float reach) const;
	int addCell(int x, int y, float z, bool isSteady);
	bool hasFloorBelow(const NavVec &origin, trace_t *floor = NULL) const;
	bool findFloor(NavVec from, float down, int type, float *z, bool *isSteady, bool *isDrop) const;
	int seed(const NavVec &origin, float down);
	int addPerch(const NavVec &origin);
	void spread();
	void spreadTo(int index, int direction);
	bool moveOver(const NavVec &origin, NavVec ahead, int type, float stepHeight, NavVec *over) const;
	void checkSlopes(size_t firstCell);
	void checkCrossing(int from, int direction);

	void exploreBorders(size_t firstCell);
	void explore(int cell, int heading);
	void addCandidate(int from, const Run &run, bool isJump, bool canRunUp, const NavVec &runUp);
	void addLadderDown(int top, int bottom);
	bool isNear(int from, int to, float cost);
	bool canStand(const NavVec &origin) const;
	bool run(const NavVec &from, float yaw, const NavVec *takeoff, const NavVec *target, int type, Run *result, bool mustStay = false, const NavVec &heading = NavVec());
	bool runOnto(const NavVec &from, float yaw, int type, Run *result);
	bool isReliable(const NavLink &link, bool isStrict);

	void spreadStances();
	void removeLedges();
	int nearestKept(int cell) const;
	void buildPolygons();
	void buildPortals();
	void buildLinks();
	void removeUnreached(const vector<int> &seedCells);
};

//
// Floor
//

// Returns where the hull stops. Tracing for no entity at all would skip the ones without an owner, so it does for
// the simulated player.
NavVec NavBaker::traceHull(trace_t *trace, const NavVec &from, const NavVec &to, float radius, float height) const
{
	vec3_t start = { from.x, from.y, from.z }, end = { to.x, to.y, to.z };
	vec3_t mins = { -radius, -radius, 0 }, maxs = { radius, radius, height };
	G_TraceCapsule(trace, start, mins, maxs, end, clientNum, PLAYER_MASK);
	return from + (to - from) * trace->fraction;
}

void NavBaker::findDeadly()
{
	for ( int i = 0; i < level.num_entities; i++ )
	{
		gentity_t *ent = &g_entities[i];
		if ( !ent->r.inuse || !ent->classname )
			continue;

		const char *classname = SL_ConvertToString(ent->classname);
		const char *targetname = ent->targetname ? SL_ConvertToString(ent->targetname) : "";
		if ( !strcmp(classname, "trigger_hurt") || !strcmp(targetname, "minefield") )
			deadly.push_back(ent);
	}
}

bool NavBaker::isDeadly(const NavVec &origin) const
{
	vec3_t mins = { origin.x - PLAYER_RADIUS, origin.y - PLAYER_RADIUS, origin.z };
	vec3_t maxs = { origin.x + PLAYER_RADIUS, origin.y + PLAYER_RADIUS, origin.z + 70 };
	for ( gentity_t *ent : deadly )
	{
		bool isApart = false;
		for ( int i = 0; i < 3; i++ )
			isApart |= mins[i] > ent->r.absmax[i] || maxs[i] < ent->r.absmin[i];
		if ( !isApart && SV_EntityContact(mins, maxs, ent) )
			return true;
	}
	return false;
}

void NavBaker::addSpawnSeeds(vector<NavVec> *seeds) const
{
	unordered_set<string> targets;
	for ( int i = 0; i < level.num_entities; i++ )
	{
		gentity_t *ent = &g_entities[i];
		if ( ent->r.inuse && ent->classname && ent->target && !strncmp(SL_ConvertToString(ent->classname), "trigger_", 8) )
			targets.insert(SL_ConvertToString(ent->target));
	}

	for ( int i = 0; i < level.num_entities; i++ )
	{
		gentity_t *ent = &g_entities[i];
		if ( !ent->r.inuse || !ent->classname )
			continue;

		// Triggers often teleport to what they target
		const char *classname = SL_ConvertToString(ent->classname);
		bool isSpawn = !strncmp(classname, "mp_", 3) && strstr(classname, "spawn");
		bool isTarget = !strcmp(classname, "script_origin") && ent->targetname && targets.count(SL_ConvertToString(ent->targetname));
		if ( isSpawn || isTarget )
			seeds->push_back(NavVec(ent->r.currentOrigin));
	}
}

int NavBaker::findCell(int x, int y, float z, float reach) const
{
	auto column = columns.find(columnKey(x, y));
	int best = -1;
	for ( int i = column == columns.end() ? -1 : column->second; i >= 0; i = cells[i].below )
	{
		float distance = fabsf(cells[i].z - z);
		if ( distance > reach )
			continue;

		reach = distance;
		best = i;
	}
	return best;
}

int NavBaker::addCell(int x, int y, float z, bool isSteady)
{
	int found = findCell(x, y, z, FLOOR_GAP);
	if ( found >= 0 )
		return found;

	if ( cells.size() >= MAX_CELLS )
		return -1;

	Cell cell;
	cell.x = x;
	cell.y = y;
	cell.z = z;
	cell.type = 0;
	cell.isSteady = isSteady;
	cell.crossings = 0;
	cell.isRemoved = false;
	cell.polygon = -1;
	for ( int i = 0; i < 4; i++ )
	{
		cell.next[i] = -1;
		cell.isDrop[i] = false;
	}

	NavVec origin(x * CELL_SIZE, y * CELL_SIZE, z);
	for ( int type = NAV_WALK; type <= NAV_PRONE && !cell.type; type <<= 1 )
	{
		trace_t trace;
		traceHull(&trace, origin, origin, PLAYER_RADIUS, TypeHeight(type));
		if ( !trace.startsolid )
			cell.type = type;
	}
	if ( !cell.type || isDeadly(origin) )
		return -1;

	int index = cells.size();
	auto column = columns.insert(make_pair(columnKey(x, y), -1)).first;
	cell.below = column->second;
	column->second = index;
	cells.push_back(cell);
	open.push_back(index);
	return index;
}

// Under the middle of a player standing there, who otherwise hangs over a ledge
bool NavBaker::hasFloorBelow(const NavVec &origin, trace_t *floor) const
{
	trace_t trace;
	traceHull(&trace, origin + NavVec(0, 0, 1), origin - NavVec(0, 0, STEP_HEIGHT + 6), 3, 6);
	if ( floor )
		*floor = trace;
	return trace.fraction < 1;
}

// Drops the hull and says where it stands, which needs floor below its middle
bool NavBaker::findFloor(NavVec from, float down, int type, float *z, bool *isSteady, bool *isDrop) const
{
	trace_t trace;
	NavVec floor = traceHull(&trace, from, from - NavVec(0, 0, down), PLAYER_RADIUS, TypeHeight(type));
	if ( trace.startsolid )
		return false;

	if ( trace.fraction == 1 )
	{
		*isDrop = true;
		return false;
	}

	trace_t middle;
	if ( !hasFloorBelow(floor, &middle) )
	{
		*isDrop = true;
		return false;
	}

	// The hull rests at a slant on the edge of a step
	*z = floor.z;
	*isSteady = trace.normal[2] >= MIN_FLOOR_NORMAL;
	return *isSteady || middle.normal[2] >= MIN_FLOOR_NORMAL;
}

// Adds the cells around a place in the open and returns the closest one
int NavBaker::seed(const NavVec &origin, float down)
{
	int centerX = lroundf(origin.x / CELL_SIZE), centerY = lroundf(origin.y / CELL_SIZE);
	int best = -1;
	float bestDistance = FLT_MAX;
	for ( int y = centerY - 1; y <= centerY + 1; y++ )
	{
		for ( int x = centerX - 1; x <= centerX + 1; x++ )
		{
			trace_t trace;
			NavVec from = origin + NavVec(0, 0, 4);
			NavVec over = traceHull(&trace, from, NavVec(x * CELL_SIZE, y * CELL_SIZE, from.z), PLAYER_RADIUS, 30);
			float z;
			bool isSteady, isDrop;
			if ( trace.startsolid || trace.fraction < 1 || !findFloor(over, down, NAV_PRONE, &z, &isSteady, &isDrop) )
				continue;

			int cell = addCell(x, y, z, isSteady);
			float distance = (over - origin).flatLength();
			if ( cell < 0 || distance >= bestDistance )
				continue;

			best = cell;
			bestDistance = distance;
		}
	}
	return best;
}

// Adds the cell closest to where a player stands on an edge, without floor below the middle
int NavBaker::addPerch(const NavVec &origin)
{
	int centerX = lroundf(origin.x / CELL_SIZE), centerY = lroundf(origin.y / CELL_SIZE);
	int bestX = 0, bestY = 0;
	float bestZ = 0, bestDistance = FLT_MAX;
	for ( int y = centerY - 1; y <= centerY + 1; y++ )
	{
		for ( int x = centerX - 1; x <= centerX + 1; x++ )
		{
			trace_t trace;
			NavVec from = origin + NavVec(0, 0, 4);
			NavVec over = traceHull(&trace, from, NavVec(x * CELL_SIZE, y * CELL_SIZE, from.z), PLAYER_RADIUS, 70);
			float distance = (over - from).flatLength();
			if ( trace.startsolid || trace.fraction < 1 || distance >= bestDistance )
				continue;

			NavVec floor = traceHull(&trace, over, over - NavVec(0, 0, 8), PLAYER_RADIUS, 70);
			if ( trace.fraction == 1 || trace.normal[2] < MIN_FLOOR_NORMAL )
				continue;

			bestX = x;
			bestY = y;
			bestZ = floor.z;
			bestDistance = distance;
		}
	}
	return bestDistance < FLT_MAX ? addCell(bestX, bestY, bestZ, true) : -1;
}

void NavBaker::spread()
{
	size_t firstCell = checkedCells;
	while ( !open.empty() )
	{
		int index = open.front();
		open.pop_front();
		for ( int direction = 0; direction < 4; direction++ )
			spreadTo(index, direction);
	}
	checkedCells = cells.size();
	checkSlopes(firstCell);
}

void NavBaker::spreadTo(int index, int direction)
{
	const NavVec origin = at(index);
	int x = cells[index].x + stepX[direction], y = cells[index].y + stepY[direction];
	NavVec ahead(x * CELL_SIZE, y * CELL_SIZE, 0);

	for ( int type = cells[index].type; type <= NAV_PRONE; type <<= 1 )
	{
		float stepHeight = type == NAV_PRONE ? PRONE_STEP_HEIGHT : STEP_HEIGHT;
		NavVec over;
		if ( !moveOver(origin, ahead, type, stepHeight, &over) )
			continue;

		float z;
		bool isSteady, isDrop = false;
		if ( !findFloor(over, over.z - origin.z + stepHeight, type, &z, &isSteady, &isDrop) )
		{
			cells[index].isDrop[direction] = isDrop;
			return;
		}

		int next = addCell(x, y, z, isSteady);
		if ( next < 0 )
			return;

		// Something between the two can hang lower than over this one
		if ( type > cells[index].type )
			cells[next].type = max(cells[next].type, type);
		cells[index].next[direction] = next;
		return;
	}
}

// Moves the hull level first and a step up only when that is blocked, as the game does: under something low there
// is no room to step up
bool NavBaker::moveOver(const NavVec &origin, NavVec ahead, int type, float stepHeight, NavVec *over) const
{
	trace_t trace;
	float height = TypeHeight(type);
	ahead.z = origin.z;
	*over = traceHull(&trace, origin, ahead, PLAYER_RADIUS, height);
	if ( trace.startsolid )
		return false;
	if ( trace.fraction == 1 )
		return true;

	NavVec up = traceHull(&trace, origin, origin + NavVec(0, 0, stepHeight), PLAYER_RADIUS, height);
	ahead.z = up.z;
	*over = traceHull(&trace, up, ahead, PLAYER_RADIUS, height);
	return trace.fraction == 1;
}

// Keeps the steps over places too steep to stand on, such as the edges of stairs, only where a player gets across
void NavBaker::checkSlopes(size_t firstCell)
{
	for ( size_t i = firstCell; i < cells.size(); i++ )
		for ( int direction = 0; direction < 4 && cells[i].isSteady; direction++ )
			if ( cells[i].next[direction] >= 0 && !cells[cells[i].next[direction]].isSteady )
				checkCrossing(i, direction);

	for ( size_t i = firstCell; i < cells.size(); i++ )
	{
		for ( int direction = 0; direction < 4; direction++ )
		{
			int next = cells[i].next[direction];
			if ( next < 0 || (cells[i].isSteady && cells[next].isSteady) )
				continue;

			int along = 1 << direction, across = 15 & ~(along | 1 << (direction + 2) % 4);
			bool isCrossed = (cells[i].isSteady || cells[i].crossings & along) && (cells[next].isSteady || cells[next].crossings & along);
			bool isBeside = !cells[i].isSteady && !cells[next].isSteady && cells[i].crossings & cells[next].crossings & across;
			if ( !isCrossed && !isBeside )
				cells[i].next[direction] = -1;
		}
	}
}

void NavBaker::checkCrossing(int from, int direction)
{
	vector<int> slope;
	int to = cells[from].next[direction];
	for ( ; to >= 0 && !cells[to].isSteady; to = cells[to].next[direction] )
	{
		if ( slope.size() == MAX_CROSSING_CELLS )
			return;
		slope.push_back(to);
	}
	if ( to < 0 || cells[from].type != NAV_WALK || cells[to].type != NAV_WALK )
		return;

	SimulatedPlayer player(clientNum, at(from), NAV_WALK);
	float length = (at(to) - at(from)).flatLength();
	for ( int frame = 0; frame < 10 + (int)slope.size() * 2; frame++ )
	{
		player.move(0, direction * 90, KEY_MASK_FORWARD, 0);
		if ( (player.origin() - at(from)).flatLength() < length )
			continue;

		if ( fabsf(player.origin().z - at(to).z) < STEP_HEIGHT )
			for ( int cell : slope )
				cells[cell].crossings |= 1 << direction;
		return;
	}
}

//
// Moves
//

static float YawOf(const NavVec &way)
{
	return atan2f(way.y, way.x) * (180 / M_PI);
}

static bool IsAt(const NavVec &target, const NavVec &origin)
{
	return (target - origin).flatLength() < ARRIVE_DISTANCE && fabsf(target.z - origin.z) < STEP_HEIGHT;
}

bool NavBaker::canStand(const NavVec &origin) const
{
	trace_t trace;
	traceHull(&trace, origin, origin, PLAYER_RADIUS, TypeHeight(NAV_WALK));
	return !trace.startsolid;
}

// Moves a player the way bots do: looking at and running to the next point. Without a target it keeps the
// heading until it stands somewhere else. With `mustStay` the target has to be a place
// to stop at too. It starts at full speed towards `heading`, if given.
bool NavBaker::run(const NavVec &from, float yaw, const NavVec *takeoff, const NavVec *target, int type, Run *result, bool mustStay, const NavVec &heading)
{
	int stance = type == NAV_CROUCH || type == NAV_PRONE ? type : (int)NAV_WALK;
	SimulatedPlayer player(clientNum, from, stance);
	runs++;

	player.setVelocity(heading * (RUN_SPEED / NavMesh::costScale(stance)));

	bool hasTakenOff = !takeoff, hasLeftGround = false, isLadderDown = type == NAV_LADDER && target && target->z < from.z;
	float peak = from.z, ladderYaw = 0;
	int stuckFrames = 0, arrivedFrame = -1;
	result->type = stance;
	result->end = from;
	result->time = 0;

	for ( int frame = 0; frame < MAX_FRAMES; frame++ )
	{
		NavVec before = player.origin();
		bool wasMantling = player.isMantling();
		if ( !hasTakenOff && (*takeoff - before).flatLength() < ARRIVE_DISTANCE )
			hasTakenOff = true;

		const NavVec *goal = hasTakenOff ? target : takeoff;
		if ( goal && (*goal - before).flatLength() > 1 )
			yaw = YawOf(*goal - before);
		if ( !player.isOnLadder() )
			ladderYaw = isLadderDown ? yaw + 180 : yaw;

		bool isJumping = hasTakenOff && arrivedFrame < 0 && (type == NAV_MANTLE || (type == NAV_JUMP && !hasLeftGround));
		player.move(player.isOnLadder() ? -70 : 0, ladderYaw, isLadderDown ? KEY_MASK_BACK : KEY_MASK_FORWARD, isJumping ? KEY_MASK_JUMP : 0);

		NavVec origin = player.origin();
		if ( isDeadly(origin) )
			return false;

		if ( stance != NAV_WALK && (player.isMantling() || player.isOnLadder()) )
			return false;

		if ( player.isMantling() )
			result->type = NAV_MANTLE;
		else if ( player.isOnLadder() && result->type == NAV_WALK )
			result->type = NAV_LADDER;

		if ( player.isMantling() || player.isOnLadder() )
		{
			hasLeftGround = true;
			peak = origin.z;
			continue;
		}

		// Up into a low place, where it can't move until it gets down
		if ( wasMantling && !canStand(origin) )
		{
			result->end = origin;
			result->time = (frame + 1) * FRAME_MS / 1000.0f;
			return !target || IsAt(*target, origin);
		}

		if ( !player.isOnGround() )
		{
			hasLeftGround = true;
			peak = max(peak, origin.z);
			if ( peak - origin.z > fallLimit )
				return false;
			continue;
		}
		peak = origin.z;

		if ( arrivedFrame >= 0 )
		{
			if ( fabsf(target->z - origin.z) > STEP_HEIGHT )
				return false;
			if ( frame >= arrivedFrame + STAY_FRAMES )
				return true;
			continue;
		}

		result->end = origin;
		result->time = (frame + 1) * FRAME_MS / 1000.0f;
		if ( hasTakenOff && target && IsAt(*target, origin) )
		{
			if ( !mustStay )
				return true;
			arrivedFrame = frame;
			continue;
		}

		// The top of a ladder is a narrow edge, so without a target it goes on until it stands on more than that
		if ( hasTakenOff && !target && (hasLeftGround || (origin - from).flatLength() > 40) && hasFloorBelow(origin) )
			return true;

		// Landed short of the target
		if ( target && hasLeftGround && origin.z < target->z - STEP_HEIGHT * 2 && !isLadderDown )
			return false;

		stuckFrames = (origin - before).length() < 1 ? stuckFrames + 1 : 0;
		if ( stuckFrames > 4 && frame > 6 )
			return false;
	}
	return false;
}

// Bots arrive a little off and at any speed, so a move that needs its exact start is no use. A strict check also takes
// them coming out of a turn, and staying where it ends.
bool NavBaker::isReliable(const NavLink &link, bool isStrict)
{
	const NavVec *takeoff = (link.takeoff - link.from).length() > 1 ? &link.takeoff : NULL;
	NavVec way = link.to - link.from, ahead = (takeoff ? *takeoff : link.to) - link.from;
	way.z = ahead.z = 0;
	way = way * (1 / max(way.length(), 1.0f));
	Run result;
	if ( !run(link.from, 0, takeoff, &link.to, link.type, &result, isStrict, ahead * (1 / max(ahead.length(), 1.0f))) )
		return false;

	for ( int side = -1; side <= 1; side += 2 )
	{
		NavVec aside(-way.y * side, way.x * side, 0);
		trace_t trace;
		NavVec start = traceHull(&trace, link.from, link.from + aside * START_SPREAD, PLAYER_RADIUS, TypeHeight(link.type));
		if ( trace.startsolid )
			continue;

		if ( !run(start, 0, takeoff, &link.to, link.type, &result, isStrict) )
			return false;

		// Neither a drop nor a jump leaves time to lose the speed of a turn. Bots can rest before a jump.
		bool isAfterTurn = link.type <= NAV_PRONE || (isStrict && link.type == NAV_JUMP && !takeoff);
		if ( isAfterTurn && !run(start, 0, takeoff, &link.to, link.type, &result, isStrict, aside * -1) )
			return false;
	}
	return true;
}

// Whether a short walk leads there anyway
bool NavBaker::isNear(int from, int to, float cost)
{
	float limit = cost * LINK_GAIN + LINK_GAIN_FLAT;
	if ( (at(to) - at(from)).length() > limit )
		return false;

	reachedRound++;
	reachedIn.resize(cells.size(), 0);
	reached.assign(1, from);
	reachedIn[from] = reachedRound;
	size_t done = 0;
	for ( float walked = 0; walked <= limit && done < reached.size(); walked += CELL_SIZE * 0.85f )
	{
		for ( size_t end = reached.size(); done < end; done++ )
		{
			if ( reached[done] == to )
				return true;

			for ( int next : cells[reached[done]].next )
			{
				if ( next < 0 || reachedIn[next] == reachedRound )
					continue;

				reachedIn[next] = reachedRound;
				reached.push_back(next);
			}
		}
	}
	return false;
}

void NavBaker::addCandidate(int from, const Run &found, bool isJump, bool canRunUp, const NavVec &runUp)
{
	int to = findCell(lroundf(found.end.x / CELL_SIZE), lroundf(found.end.y / CELL_SIZE), found.end.z, STEP_HEIGHT);
	if ( to < 0 )
		to = seed(found.end, STEP_HEIGHT * 2);
	if ( to < 0 || to == from )
		return;

	spread();
	if ( isNear(from, to, found.time * RUN_SPEED) )
		return;

	// Has to work again when aimed at the cell, without a run-up if it can
	int type = found.type == NAV_WALK && isJump ? (int)NAV_JUMP : found.type;
	NavVec takeoff = at(from), target = at(to), start = takeoff;
	Run aimed;
	if ( !run(start, 0, NULL, &target, type, &aimed) )
	{
		if ( type != NAV_JUMP || !canRunUp )
			return;

		start = runUp;
		if ( !run(start, 0, &takeoff, &target, type, &aimed) )
			return;
	}
	if ( type == NAV_WALK && aimed.type != NAV_WALK )
		type = aimed.type;

	Candidate candidate;
	candidate.from = from;
	candidate.to = to;
	candidate.link.from = start;
	candidate.link.takeoff = takeoff;
	candidate.link.to = target;
	candidate.link.type = type;
	candidate.link.cost = max(aimed.time * RUN_SPEED, (target - start).length());
	if ( type == NAV_JUMP || type == NAV_MANTLE )
		candidate.link.cost += JUMP_COST;
	candidates.push_back(candidate);

	if ( type == NAV_LADDER && target.z > takeoff.z )
		addLadderDown(to, from);
}

void NavBaker::addLadderDown(int top, int bottom)
{
	NavVec start = at(top), target = at(bottom);
	Run down;
	if ( !run(start, 0, NULL, &target, NAV_LADDER, &down) )
		return;

	Candidate candidate;
	candidate.from = top;
	candidate.to = bottom;
	candidate.link.from = candidate.link.takeoff = start;
	candidate.link.to = target;
	candidate.link.type = down.type == NAV_LADDER ? NAV_LADDER : NAV_WALK;
	candidate.link.cost = max(down.time * RUN_SPEED, (target - start).length());
	candidates.push_back(candidate);
}

void NavBaker::exploreBorders(size_t firstCell)
{
	for ( size_t i = firstCell; i < cells.size(); i++ )
	{
		if ( !cells[i].isSteady )
			continue;

		for ( int heading = 0; heading < HEADINGS; heading++ )
		{
			// Diagonals count when both sides end here
			int a = heading / 2, b = (heading + 1) / 2 % 4;
			if ( cells[i].next[a] >= 0 || cells[i].next[b] >= 0 )
				continue;

			uint64_t place = columnKey(floorf((float)cells[i].x / BORDER_SPACING), floorf((float)cells[i].y / BORDER_SPACING));
			uint64_t key = (place * 1000003 ^ (int)floorf(cells[i].z / 32)) * HEADINGS + heading;
			if ( triedBorders.insert(key).second )
				explore(i, heading);
		}
	}
}

void NavBaker::explore(int cell, int heading)
{
	const NavVec origin = at(cell);
	float yaw = heading * 45, radians = yaw * (M_PI / 180);
	NavVec forward(cosf(radians), sinf(radians), 0);

	int stance = cells[cell].type;
	float stepHeight = stance == NAV_PRONE ? PRONE_STEP_HEIGHT : STEP_HEIGHT;
	trace_t trace;
	NavVec knee = origin + NavVec(0, 0, stepHeight);
	traceHull(&trace, knee, knee + forward * 16, PLAYER_RADIUS, TypeHeight(stance) - stepHeight);
	bool isBlocked = trace.startsolid || trace.fraction * 16 < 8;
	bool isLadder = isBlocked && trace.surfaceFlags & SURF_LADDER;

	// From low places only down off a ledge, as anything else takes standing up
	Run found;
	if ( stance != NAV_WALK )
	{
		if ( !isBlocked && run(origin, yaw, NULL, NULL, stance, &found) )
			addCandidate(cell, found, false, false, origin);
		return;
	}

	if ( !isBlocked )
	{
		// Off the ledge, and over the gap
		if ( run(origin, yaw, NULL, NULL, NAV_WALK, &found) )
			addCandidate(cell, found, false, false, origin);

		int runUp = cell, back = (heading / 2 + 2) % 4, otherBack = ((heading + 1) / 2 + 2) % 4;
		for ( int i = 0; i < RUN_UP_CELLS; i++ )
		{
			int next = cells[runUp].next[i % 2 ? otherBack : back];
			if ( next < 0 || cells[next].type != NAV_WALK )
				break;
			runUp = next;
		}
		NavVec start = at(runUp);
		bool canRunUp = (origin - start).flatLength() > CELL_SIZE * 3;
		if ( run(canRunUp ? start : origin, yaw, canRunUp ? &origin : NULL, NULL, NAV_JUMP, &found) )
			addCandidate(cell, found, true, canRunUp, start);
		return;
	}

	if ( isLadder && runOnto(origin, yaw, NAV_LADDER, &found) )
	{
		addCandidate(cell, found, false, false, origin);
		return;
	}

	// Onto or over it, if there is an opening above
	bool hasOpening = false;
	for ( float lift = STEP_HEIGHT; lift <= OPENING_REACH && !hasOpening; lift += OPENING_SPACING )
	{
		NavVec above = traceHull(&trace, origin, origin + NavVec(0, 0, lift), PLAYER_RADIUS, 30);
		if ( trace.fraction < 1 )
			break;

		traceHull(&trace, above, above + forward * 24, PLAYER_RADIUS, 30);
		hasOpening = trace.fraction * 24 >= 12;
	}
	if ( !hasOpening )
		return;

	if ( (runOnto(origin, yaw, NAV_JUMP, &found) && (found.end - origin).flatLength() > 12)
		|| (runOnto(origin, yaw, NAV_MANTLE, &found) && (found.end - origin).flatLength() > 12) )
		addCandidate(cell, found, true, false, origin);
}

// Also takes an edge it gets stuck on, like the top of a ladder, as the way on can be beside or behind it
bool NavBaker::runOnto(const NavVec &from, float yaw, int type, Run *result)
{
	if ( run(from, yaw, NULL, NULL, type, result) )
		return true;

	if ( result->end.z < from.z + STEP_HEIGHT )
		return false;

	int perch = addPerch(result->end);
	if ( perch < 0 )
		return false;

	result->end = at(perch);
	return true;
}

//
// Polygons
//

void NavBaker::spreadStances()
{
	for ( int type = NAV_CROUCH; type <= NAV_PRONE; type <<= 1 )
	{
		vector<int> low;
		for ( size_t i = 0; i < cells.size(); i++ )
			if ( cells[i].type == type )
				low.push_back(i);

		size_t done = 0;
		for ( int step = 0; step < STANCE_SPREAD; step++ )
		{
			for ( size_t end = low.size(); done < end; done++ )
			{
				for ( int next : cells[low[done]].next )
				{
					if ( next < 0 || cells[next].type >= type )
						continue;

					cells[next].type = type;
					low.push_back(next);
				}
			}
		}
	}
}

// Bots cut corners, so the mesh keeps a cell in from drops where that leaves a way
void NavBaker::removeLedges()
{
	vector<char> isLedge(cells.size(), 0);
	for ( size_t i = 0; i < cells.size(); i++ )
		for ( int direction = 0; direction < 4; direction++ )
			isLedge[i] |= cells[i].isDrop[direction];

	for ( size_t i = 0; i < cells.size(); i++ )
	{
		if ( !isLedge[i] )
			continue;

		// The ring around the cell, to see whether what is left of it stays in one piece
		bool ring[8];
		bool hasInner = false;
		for ( int direction = 0; direction < 4; direction++ )
		{
			int side = cells[i].next[direction];
			bool isKept = side >= 0 && !cells[side].isRemoved && cells[side].next[(direction + 2) % 4] == (int)i;
			ring[direction * 2] = isKept;
			hasInner |= isKept && !isLedge[side];
			int corner = isKept ? cells[side].next[(direction + 1) % 4] : -1;
			ring[direction * 2 + 1] = corner >= 0 && !cells[corner].isRemoved;
		}

		int pieces = 0;
		for ( int direction = 0; direction < 4; direction++ )
			pieces += ring[direction * 2] && !(ring[direction * 2 + 1] && ring[(direction * 2 + 2) % 8]);
		cells[i].isRemoved = hasInner && pieces <= 1;
	}
}

int NavBaker::nearestKept(int cell) const
{
	vector<int> around(1, cell);
	for ( size_t i = 0; i < around.size() && i < 64; i++ )
	{
		if ( !cells[around[i]].isRemoved )
			return around[i];

		for ( int next : cells[around[i]].next )
			if ( next >= 0 && find(around.begin(), around.end(), next) == around.end() )
				around.push_back(next);
	}
	return -1;
}

void NavBaker::buildPolygons()
{
	// Cells far from a border first, so open floor becomes few large rectangles
	vector<int> distance(cells.size(), -1), order;
	for ( size_t i = 0; i < cells.size(); i++ )
	{
		Cell &cell = cells[i];
		if ( cell.isRemoved )
			continue;

		bool isInner = true;
		for ( int direction = 0; direction < 4; direction++ )
		{
			// Both have to lead to each other from here on
			int next = cell.next[direction];
			if ( next >= 0 && (cells[next].isRemoved || cells[next].next[(direction + 2) % 4] != (int)i) )
				cell.next[direction] = -1;
			isInner &= cell.next[direction] >= 0 && cells[cell.next[direction]].type == cell.type;
		}
		if ( isInner )
			continue;

		distance[i] = 0;
		order.push_back(i);
	}
	for ( size_t i = 0; i < order.size(); i++ )
	{
		for ( int next : cells[order[i]].next )
		{
			if ( next < 0 || distance[next] >= 0 )
				continue;

			distance[next] = distance[order[i]] + 1;
			order.push_back(next);
		}
	}

	for ( size_t i = order.size(); i-- > 0; )
	{
		int first = order[i];
		if ( cells[first].polygon >= 0 )
			continue;

		float slope[2] = { 0, 0 };
		for ( int axis = 0; axis < 2; axis++ )
		{
			int low = first, high = first;
			for ( int step = 0; step < 4; step++ )
			{
				if ( cells[low].next[axis + 2] >= 0 )
					low = cells[low].next[axis + 2];
				if ( cells[high].next[axis] >= 0 )
					high = cells[high].next[axis];
			}
			int span = axis ? cells[high].y - cells[low].y : cells[high].x - cells[low].x;
			if ( span )
				slope[axis] = (cells[high].z - cells[low].z) / (span * CELL_SIZE);
		}

		int index = mesh->polygons.size();
		int width = 1, height = 1;
		vector<int> rows(1, first); // Row by row
		cells[first].polygon = index;
		bool isStopped[4] = { false, false, false, false };
		for ( int direction = 0; !(isStopped[0] && isStopped[1] && isStopped[2] && isStopped[3]); direction = (direction + 1) % 4 )
		{
			if ( isStopped[direction] )
				continue;

			bool isX = direction % 2 == 0;
			vector<int> side;
			isStopped[direction] = (isX ? width : height) >= MAX_POLYGON_CELLS;
			for ( int step = 0; step < (isX ? height : width) && !isStopped[direction]; step++ )
			{
				int edge = isX ? rows[step * width + (direction == 0 ? width - 1 : 0)] : rows[(direction == 1 ? height - 1 : 0) * width + step];
				int next = cells[edge].next[direction];
				isStopped[direction] = next < 0 || cells[next].polygon >= 0 || cells[next].type != cells[first].type
					|| (step && cells[side.back()].next[isX ? 1 : 0] != next)
					|| fabsf(cells[first].z + ((cells[next].x - cells[first].x) * slope[0] + (cells[next].y - cells[first].y) * slope[1]) * CELL_SIZE - cells[next].z) > PLANE_TOLERANCE;
				side.push_back(next);
			}
			if ( isStopped[direction] )
				continue;

			for ( int next : side )
				cells[next].polygon = index;
			if ( isX )
			{
				vector<int> wider;
				for ( int row = 0; row < height; row++ )
				{
					if ( direction == 2 )
						wider.push_back(side[row]);
					wider.insert(wider.end(), rows.begin() + row * width, rows.begin() + (row + 1) * width);
					if ( direction == 0 )
						wider.push_back(side[row]);
				}
				rows.swap(wider);
				width++;
			}
			else
			{
				rows.insert(direction == 1 ? rows.end() : rows.begin(), side.begin(), side.end());
				height++;
			}
		}

		NavVec low = at(rows.front()), high = at(rows.back());
		NavPolygon polygon;
		polygon.minX = low.x;
		polygon.minY = low.y;
		polygon.maxX = high.x;
		polygon.maxY = high.y;
		polygon.slopeX = slope[0];
		polygon.slopeY = slope[1];
		polygon.z = cells[first].z - (at(first).x - low.x) * slope[0] - (at(first).y - low.y) * slope[1];
		polygon.type = cells[first].type;
		mesh->polygons.push_back(polygon);
	}
}

void NavBaker::buildPortals()
{
	for ( size_t i = 0; i < cells.size(); i++ )
	{
		for ( int axis = 0; axis < 2; axis++ )
		{
			int next = cells[i].next[axis], along = 1 - axis;
			if ( cells[i].isRemoved || next < 0 || cells[next].polygon == cells[i].polygon )
				continue;

			// Starts where the pair before joins no other two cells of the same polygons
			int polygonA = cells[i].polygon, polygonB = cells[next].polygon;
			int before = cells[i].next[along + 2], beforeNext = cells[next].next[along + 2];
			if ( before >= 0 && beforeNext >= 0 && cells[before].next[axis] == beforeNext && cells[before].polygon == polygonA && cells[beforeNext].polygon == polygonB )
				continue;

			int last = i, lastNext = next;
			while ( true )
			{
				int after = cells[last].next[along], afterNext = cells[lastNext].next[along];
				if ( after < 0 || afterNext < 0 || cells[after].next[axis] != afterNext || cells[after].polygon != polygonA || cells[afterNext].polygon != polygonB )
					break;
				last = after;
				lastNext = afterNext;
			}

			NavPortal portal;
			portal.polygons[0] = polygonA;
			portal.polygons[1] = polygonB;
			portal.axis = axis;
			portal.at = ((axis ? cells[i].y : cells[i].x) + 0.5f) * CELL_SIZE;
			portal.low = (axis ? cells[i].x : cells[i].y) * CELL_SIZE;
			portal.high = (axis ? cells[last].x : cells[last].y) * CELL_SIZE;
			mesh->portals.push_back(portal);
		}
	}
}

// Keeps a link if it still saves something next to the mesh and the cheaper links
void NavBaker::buildLinks()
{
	// Cheapest first, where tricky ones go back in line at their higher cost
	priority_queue<Candidate> line(less<Candidate>(), candidates);
	mesh->prepare();
	while ( !line.empty() )
	{
		Candidate candidate = line.top();
		line.pop();
		int from = nearestKept(candidate.from), to = nearestKept(candidate.to);
		if ( from < 0 || to < 0 )
			continue;

		NavLink link = candidate.link;
		if ( from != candidate.from && (link.from - link.takeoff).length() < 1 )
			link.from = at(from);
		link.polygons[0] = cells[from].polygon;
		link.polygons[1] = cells[to].polygon;
		if ( link.polygons[0] == link.polygons[1] )
			continue;

		float limit = link.cost * LINK_GAIN + LINK_GAIN_FLAT, cost;
		if ( mesh->findPath(at(from), at(to), 0, NULL, &cost, limit) && cost <= limit )
			continue;

		if ( !candidate.isTricky && !isReliable(candidate.link, true) )
		{
			if ( !isReliable(candidate.link, false) )
				continue;

			candidate.isTricky = true;
			candidate.link.cost += TRICKY_COST;
			line.push(candidate);
			continue;
		}
		mesh->addBakedLink(link);
	}
}

// Keeps the portals or links between kept polygons, with the polygons' new indexes
template <typename T> static void keepReached(vector<T> &items, const vector<int> &index)
{
	vector<T> kept;
	for ( auto item : items )
	{
		item.polygons[0] = index[item.polygons[0]];
		item.polygons[1] = index[item.polygons[1]];
		if ( item.polygons[0] >= 0 && item.polygons[1] >= 0 )
			kept.push_back(item);
	}
	items.swap(kept);
}

// Leaves out what only moves that proved unreliable lead to
void NavBaker::removeUnreached(const vector<int> &seedCells)
{
	vector<int> index(mesh->polygons.size(), -1), queue;
	for ( int cell : seedCells )
	{
		int kept = nearestKept(cell);
		if ( kept >= 0 && index[cells[kept].polygon] < 0 )
		{
			index[cells[kept].polygon] = 0;
			queue.push_back(cells[kept].polygon);
		}
	}

	vector<vector<int> > leadsTo(mesh->polygons.size());
	for ( auto &portal : mesh->portals )
	{
		leadsTo[portal.polygons[0]].push_back(portal.polygons[1]);
		leadsTo[portal.polygons[1]].push_back(portal.polygons[0]);
	}
	for ( auto &link : mesh->links )
		leadsTo[link.polygons[0]].push_back(link.polygons[1]);

	for ( size_t i = 0; i < queue.size(); i++ )
	{
		for ( int next : leadsTo[queue[i]] )
		{
			if ( index[next] >= 0 )
				continue;
			index[next] = 0;
			queue.push_back(next);
		}
	}

	vector<NavPolygon> polygons;
	for ( size_t i = 0; i < index.size(); i++ )
	{
		if ( index[i] < 0 )
			continue;
		index[i] = polygons.size();
		polygons.push_back(mesh->polygons[i]);
	}
	mesh->polygons.swap(polygons);
	keepReached(mesh->portals, index);
	keepReached(mesh->links, index);
}

bool NavBaker::bake(const vector<NavVec> &extraSeeds)
{
	fallLimit = Dvar_FindVar("bg_fallDamageMinHeight")->current.decimal;
	reachedRound = 0;
	checkedCells = 0;
	runs = 0;
	findDeadly();

	vector<NavVec> seeds = extraSeeds;
	addSpawnSeeds(&seeds);
	vector<int> seedCells;
	for ( auto &origin : seeds )
	{
		int cell = seed(origin, 512);
		if ( cell >= 0 )
			seedCells.push_back(cell);
	}
	spread();
	Com_Printf("navmesh: %i seeds spread over %i cells\n", (int)seeds.size(), (int)cells.size());

	exploreBorders(0);
	Com_Printf("navmesh: %i runs found %i moves, now %i cells\n", runs, (int)candidates.size(), (int)cells.size());
	if ( cells.empty() )
		return false;
	if ( cells.size() >= MAX_CELLS )
		Com_Printf("navmesh: stopped at %i cells, the mesh has gaps\n", MAX_CELLS);

	spreadStances();
	removeLedges();
	buildPolygons();
	buildPortals();
	buildLinks();
	removeUnreached(seedCells);
	Com_Printf("navmesh: %i polygons, %i portals, %i links\n", (int)mesh->polygons.size(), (int)mesh->portals.size(), (int)mesh->links.size());
	return true;
}

bool BakeNavMesh(const vector<NavVec> &seeds, NavMesh *mesh)
{
	// The engine looks the simulated player up among the clients, so it borrows a free slot
	int slot = level.maxclients - 1;
	while ( slot >= 0 && svs.clients[slot].state != CS_FREE )
		slot--;
	if ( slot < 0 )
	{
		Com_Printf("navmesh: a bake needs a free player slot\n");
		return false;
	}

	static gclient_t clientBefore;
	bgs_t *bgsBefore = bgs;
	clientBefore = level.clients[slot];
	bgs = &level_bgs;

	NavBaker baker(mesh, slot);
	bool isBaked = baker.bake(seeds);

	bgs = bgsBefore;
	level.clients[slot] = clientBefore;
	return isBaked;
}
