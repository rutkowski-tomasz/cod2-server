#include "navmesh.hpp"

#include <float.h>
#include <stdlib.h>
#include <string.h>
#include <algorithm>
#include <queue>
#include <sstream>

#pragma GCC optimize("O2")

using namespace std;

#define NAV_MAGIC "CNAV"
#define NAV_VERSION 1
#define NAV_BUCKET_SIZE 128.0f
#define NAV_SEARCH_RADIUS 512.0f
#define NAV_STEP_HEIGHT 18.0f
#define NAV_MAX_SHORTCUTS 64
#define NAV_SMOOTH_POINTS 12

struct NavHeader
{
	char magic[4];
	int32_t version;
	int32_t polygons, portals, links;
};

float NavMesh::costScale(int type)
{
	// Running speed over the speed in the stance
	if ( type == NAV_CROUCH )
		return 1 / 0.65f;
	if ( type == NAV_PRONE )
		return 1 / 0.15f;
	return 1;
}

//
// File
//

template <typename T> static void Append(string &data, const vector<T> &items)
{
	if ( !items.empty() )
		data.append((const char *)&items[0], items.size() * sizeof(T));
}

template <typename T> static const char *Take(const char *data, int count, vector<T> &items)
{
	items.assign((const T *)data, (const T *)data + count);
	return data + count * sizeof(T);
}

string NavMesh::write() const
{
	NavHeader header;
	memcpy(header.magic, NAV_MAGIC, 4);
	header.version = NAV_VERSION;
	header.polygons = polygons.size();
	header.portals = portals.size();
	header.links = links.size();

	string data((const char *)&header, sizeof(header));
	Append(data, polygons);
	Append(data, portals);
	Append(data, links);
	return data;
}

bool NavMesh::read(const string &data)
{
	NavHeader header;
	if ( data.size() < sizeof(header) )
		return false;

	memcpy(&header, data.data(), sizeof(header));
	if ( memcmp(header.magic, NAV_MAGIC, 4) || header.version != NAV_VERSION || header.polygons < 1 || header.portals < 0 || header.links < 0 )
		return false;

	uint64_t size = sizeof(header) + (uint64_t)header.polygons * sizeof(NavPolygon) + (uint64_t)header.portals * sizeof(NavPortal) + (uint64_t)header.links * sizeof(NavLink);
	if ( data.size() != size )
		return false;

	const char *rest = data.data() + sizeof(header);
	rest = Take(rest, header.polygons, polygons);
	rest = Take(rest, header.portals, portals);
	Take(rest, header.links, links);

	for ( auto &portal : portals )
		for ( int side = 0; side < 2; side++ )
			if ( portal.polygons[side] < 0 || portal.polygons[side] >= header.polygons )
				return false;
	for ( auto &link : links )
		for ( int side = 0; side < 2; side++ )
			if ( link.polygons[side] < 0 || link.polygons[side] >= header.polygons )
				return false;

	addedLinks.clear();
	prepare();
	return true;
}

static int TypeByName(const string &name)
{
	static const char *const names[] = { "walk", "crouch", "prone", "ladder", "jump", "mantle" };
	for ( int i = 0; i < 6; i++ )
		if ( name == names[i] )
			return 1 << i;

	return atoi(name.c_str());
}

int NavMesh::readLinks(const string &text, vector<NavLink> *out) const
{
	istringstream lines(text);
	string line;
	for ( int number = 1; getline(lines, line); number++ )
	{
		size_t comment = line.find("//");
		if ( comment != string::npos )
			line.resize(comment);

		istringstream words(line);
		string type;
		if ( !(words >> type) )
			continue;

		NavLink link;
		link.type = TypeByName(type);
		link.cost = -1;
		link.polygons[0] = link.polygons[1] = -1;
		if ( link.type <= 0 || !(words >> link.from.x >> link.from.y >> link.from.z >> link.to.x >> link.to.y >> link.to.z) )
			return number;

		link.takeoff = link.from;
		bool both = false;
		string option;
		while ( words >> option )
		{
			if ( option == "both" )
				both = true;
			else if ( option.compare(0, 5, "cost=") == 0 )
				link.cost = atof(option.c_str() + 5);
			else
				return number;
		}

		out->push_back(link);
		if ( both )
		{
			swap(link.from, link.to);
			link.takeoff = link.from;
			out->push_back(link);
		}
	}
	return 0;
}

//
// Lookup tables
//

void NavMesh::prepare()
{
	search = 0;
	visits.assign(polygons.size(), Visit());

	portalsOf.assign(polygons.size(), vector<int>());
	for ( size_t i = 0; i < portals.size(); i++ )
		for ( int side = 0; side < 2; side++ )
			portalsOf[portals[i].polygons[side]].push_back(i);

	linksOf.assign(polygons.size(), vector<int>());
	for ( size_t i = 0; i < links.size(); i++ )
		linksOf[links[i].polygons[0]].push_back(i);
	prepareLinks();

	float maxX = -FLT_MAX, maxY = -FLT_MAX;
	bucketsMinX = bucketsMinY = FLT_MAX;
	for ( auto &polygon : polygons )
	{
		bucketsMinX = min(bucketsMinX, polygon.minX);
		bucketsMinY = min(bucketsMinY, polygon.minY);
		maxX = max(maxX, polygon.maxX);
		maxY = max(maxY, polygon.maxY);
	}
	bucketsX = (int)((maxX - bucketsMinX) / NAV_BUCKET_SIZE) + 1;
	bucketsY = (int)((maxY - bucketsMinY) / NAV_BUCKET_SIZE) + 1;
	buckets.assign(bucketsX * bucketsY, vector<int>());
	for ( size_t i = 0; i < polygons.size(); i++ )
	{
		const NavPolygon &p = polygons[i];
		for ( int y = (p.minY - bucketsMinY) / NAV_BUCKET_SIZE; y <= (int)((p.maxY - bucketsMinY) / NAV_BUCKET_SIZE); y++ )
			for ( int x = (p.minX - bucketsMinX) / NAV_BUCKET_SIZE; x <= (int)((p.maxX - bucketsMinX) / NAV_BUCKET_SIZE); x++ )
				buckets[y * bucketsX + x].push_back(i);
	}
}

void NavMesh::prepareLinks()
{
	addedLinksOf.assign(polygons.size(), vector<int>());
	for ( size_t i = 0; i < addedLinks.size(); i++ )
		if ( addedLinks[i].type )
			addedLinksOf[addedLinks[i].polygons[0]].push_back(i);
}

void NavMesh::addBakedLink(const NavLink &link)
{
	linksOf[link.polygons[0]].push_back(links.size());
	links.push_back(link);
}

bool NavMesh::addLink(NavLink link)
{
	NavVec closest;
	link.polygons[0] = findPolygon(link.from, &closest);
	link.polygons[1] = findPolygon(link.to, &closest);
	if ( link.polygons[0] < 0 || link.polygons[1] < 0 )
		return false;

	if ( link.cost < 0 )
		link.cost = (link.to - link.from).length() * costScale(link.type);

	addedLinks.push_back(link);
	prepareLinks();
	return true;
}

bool NavMesh::removeAddedLink(int index)
{
	if ( index < 0 || index >= (int)addedLinks.size() || !addedLinks[index].type )
		return false;

	addedLinks[index].type = 0;
	prepareLinks();
	return true;
}

int NavMesh::findPolygon(const NavVec &origin, NavVec *closest) const
{
	int centerX = floorf((origin.x - bucketsMinX) / NAV_BUCKET_SIZE);
	int centerY = floorf((origin.y - bucketsMinY) / NAV_BUCKET_SIZE);
	int best = -1;
	float bestDistance = FLT_MAX;

	for ( int ring = 0; ring * NAV_BUCKET_SIZE <= NAV_SEARCH_RADIUS; ring++ )
	{
		// Polygons outside the last ring are at least this far
		if ( bestDistance <= (ring - 1) * NAV_BUCKET_SIZE )
			break;

		for ( int y = max(centerY - ring, 0); y <= min(centerY + ring, bucketsY - 1); y++ )
		{
			for ( int x = max(centerX - ring, 0); x <= min(centerX + ring, bucketsX - 1); x++ )
			{
				if ( max(abs(x - centerX), abs(y - centerY)) != ring )
					continue;

				const vector<int> &bucket = buckets[y * bucketsX + x];
				for ( int index : bucket )
				{
					const NavPolygon &p = polygons[index];
					float px = min(max(origin.x, p.minX), p.maxX);
					float py = min(max(origin.y, p.minY), p.maxY);
					float pz = p.heightAt(px, py);
					float flat = sqrtf((px - origin.x) * (px - origin.x) + (py - origin.y) * (py - origin.y));

					// A player stands on or jumps over its floor, so one overhead counts as further away
					float over = origin.z - pz;
					if ( over < -NAV_STEP_HEIGHT )
						over *= 4;
					else if ( fabsf(over) <= NAV_STEP_HEIGHT )
						over *= 0.25f;

					float distance = flat + fabsf(over);
					if ( distance < bestDistance )
					{
						bestDistance = distance;
						best = index;
						*closest = NavVec(px, py, pz);
					}
				}
			}
		}
	}
	return best;
}

//
// Search
//

vector<NavMesh::Shortcut> NavMesh::findShortcuts(const NavVec &goal, int skipTypes) const
{
	vector<Shortcut> shortcuts;
	for ( int added = 0; added < 2; added++ )
	{
		for ( auto &link : added ? addedLinks : links )
		{
			if ( !link.type || link.types() & skipTypes || link.cost >= (link.to - link.from).length() * 0.999f )
				continue;

			Shortcut shortcut = { &link, link.cost + (goal - link.to).length() };
			shortcuts.push_back(shortcut);
		}
	}

	// One can lead to another
	for ( size_t round = 0; round < shortcuts.size() && shortcuts.size() <= NAV_MAX_SHORTCUTS; round++ )
	{
		bool changed = false;
		for ( auto &shortcut : shortcuts )
		{
			for ( auto &next : shortcuts )
			{
				float rest = shortcut.link->cost + (next.link->from - shortcut.link->to).length() + next.rest;
				if ( rest >= shortcut.rest )
					continue;

				shortcut.rest = rest;
				changed = true;
			}
		}
		if ( !changed )
			break;
	}
	return shortcuts;
}

// Where the straight way to the goal crosses the portal, or the closest place to it
static NavVec CrossPortal(const NavPortal &portal, const NavPolygon &into, const NavVec &from, const NavVec &goal)
{
	float fromAcross = portal.axis ? from.y : from.x;
	float goalAcross = portal.axis ? goal.y : goal.x;
	float along = portal.axis ? from.x : from.y;
	float goalAlong = portal.axis ? goal.x : goal.y;
	float share = (portal.at - fromAcross) / (goalAcross - fromAcross);
	if ( share > 0 && share <= 1 ) // Also false for the NaN of a way along the portal
		along += (goalAlong - along) * share;
	along = min(max(along, portal.low), portal.high);

	NavVec at = portal.axis ? NavVec(along, portal.at, 0) : NavVec(portal.at, along, 0);
	at.z = into.heightAt(at.x, at.y);
	return at;
}

bool NavMesh::findPath(const NavVec &from, const NavVec &to, int skipTypes, vector<NavPoint> *points, float *cost, float maxCost)
{
	NavVec start, goal;
	int startPolygon = findPolygon(from, &start);
	int goalPolygon = findPolygon(to, &goal);
	if ( startPolygon < 0 || goalPolygon < 0 )
		return false;

	vector<Shortcut> shortcuts = findShortcuts(goal, skipTypes);
	bool canEstimate = shortcuts.size() <= NAV_MAX_SHORTCUTS;

	typedef pair<float, int> Open;
	priority_queue<Open, vector<Open>, greater<Open> > open;

	search++;
	Visit &first = visits[startPolygon];
	first.search = search;
	first.closed = false;
	first.cost = 0;
	first.at = start;
	first.parent = -1;
	open.push(Open(0, startPolygon));

	bool isFound = false;
	while ( !open.empty() )
	{
		Open top = open.top();
		int current = top.second;
		open.pop();
		if ( visits[current].closed )
			continue;
		if ( top.first > maxCost )
			break;

		visits[current].closed = true;
		if ( current == goalPolygon )
		{
			isFound = true;
			break;
		}

		const Visit from = visits[current];
		float scale = costScale(polygons[current].type);
		size_t portalCount = portalsOf[current].size(), linkCount = linksOf[current].size(), addedCount = addedLinksOf[current].size();
		for ( size_t i = 0; i < portalCount + linkCount + addedCount; i++ )
		{
			Way way = { -1, NULL, -1 };
			NavVec at;
			float nextCost;
			if ( i < portalCount )
			{
				way.portal = portalsOf[current][i];
				const NavPortal &portal = portals[way.portal];
				way.polygon = portal.polygons[portal.polygons[0] == current];
				if ( polygons[way.polygon].type & skipTypes )
					continue;

				at = CrossPortal(portal, polygons[way.polygon], from.at, goal);
				nextCost = from.cost + (at - from.at).length() * scale;
			}
			else
			{
				way.link = i < portalCount + linkCount ? &links[linksOf[current][i - portalCount]] : &addedLinks[addedLinksOf[current][i - portalCount - linkCount]];
				if ( way.link->types() & skipTypes )
					continue;

				way.polygon = way.link->polygons[1];
				at = way.link->to;
				nextCost = from.cost + (way.link->from - from.at).length() * scale + way.link->cost;
			}

			Visit &next = visits[way.polygon];
			if ( next.search == search && (next.closed || next.cost <= nextCost) )
				continue;

			next.search = search;
			next.closed = false;
			next.cost = nextCost;
			next.at = at;
			next.parent = current;
			next.way = way;

			float rest = 0;
			if ( canEstimate )
			{
				rest = (goal - at).length();
				for ( auto &shortcut : shortcuts )
					rest = min(rest, (shortcut.link->from - at).length() + shortcut.rest);
			}
			if ( way.polygon == goalPolygon )
				rest = (goal - at).length() * costScale(polygons[goalPolygon].type);
			open.push(Open(nextCost + rest, way.polygon));
		}
	}

	if ( !isFound )
		return false;

	const Visit &last = visits[goalPolygon];
	if ( cost )
		*cost = last.cost + (goal - last.at).length() * costScale(polygons[goalPolygon].type);
	if ( points )
		buildPoints(goalPolygon, goal, points);
	return true;
}

//
// Path points
//

// Where the polygon ends at the portal
static float PortalEdge(const NavPortal &portal, const NavPolygon &polygon, int index)
{
	if ( portal.polygons[0] == index )
		return portal.axis ? polygon.maxY : polygon.maxX;
	return portal.axis ? polygon.minY : polygon.minX;
}

void NavMesh::buildPoints(int goalPolygon, const NavVec &goal, vector<NavPoint> *points) const
{
	vector<Way> ways;
	int startPolygon = goalPolygon;
	while ( visits[startPolygon].parent >= 0 )
	{
		ways.push_back(visits[startPolygon].way);
		startPolygon = visits[startPolygon].parent;
	}
	reverse(ways.begin(), ways.end());

	// Walk sections end at links
	NavVec at = visits[startPolygon].at;
	int sectionStart = startPolygon;
	vector<Way> section;
	for ( auto &way : ways )
	{
		if ( way.link )
		{
			walkSection(section, sectionStart, at, way.link->from, points);
			if ( (way.link->takeoff - way.link->from).length() > 1 )
			{
				NavPoint runUp = { way.link->from, way.link->isLeap() ? NAV_LADDER : NAV_WALK };
				points->push_back(runUp);
			}
			NavPoint takeoff = { way.link->takeoff, way.link->types() };
			points->push_back(takeoff);
			at = way.link->to;
			section.clear();
			sectionStart = way.polygon;
		}
		else
		{
			section.push_back(way);
		}
	}
	walkSection(section, sectionStart, at, goal, points);
	NavPoint end = { goal, polygons[goalPolygon].type };
	points->push_back(end);
}

static float Side(const NavVec &a, const NavVec &b, const NavVec &c)
{
	return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

// Pulls the way through the portals tight and adds its points, all but the last
void NavMesh::walkSection(const vector<Way> &ways, int polygon, const NavVec &from, const NavVec &to, vector<NavPoint> *points) const
{
	struct Corner
	{
		NavVec at;
		int polygon, gate;
		bool isStance; // The stance changes here
	};
	vector<Corner> corners(1, Corner { from, polygon, -1, false });

	// Only the polygons themselves are known to be free, so the way leaves one and enters the next at their edges
	vector<NavVec> lefts, rights;
	vector<int> gatePolygons;
	int current = polygon;
	for ( auto &way : ways )
	{
		const NavPortal &portal = portals[way.portal];
		bool isForward = portal.polygons[0] == current;
		bool isHighLeft = isForward != (portal.axis == 1);
		for ( int index : { current, way.polygon } )
		{
			float edge = PortalEdge(portal, polygons[index], index);
			NavVec low = portal.axis ? NavVec(portal.low, edge, 0) : NavVec(edge, portal.low, 0);
			NavVec high = portal.axis ? NavVec(portal.high, edge, 0) : NavVec(edge, portal.high, 0);
			lefts.push_back(isHighLeft ? high : low);
			rights.push_back(isHighLeft ? low : high);
			gatePolygons.push_back(index);
		}
		current = way.polygon;
	}
	lefts.push_back(to);
	rights.push_back(to);

	NavVec apex = from, left = lefts[0], right = rights[0];
	int leftIndex = 0, rightIndex = 0;
	for ( int i = 1; i < (int)lefts.size(); i++ )
	{
		int corner = -1;
		if ( Side(apex, right, rights[i]) >= 0 )
		{
			if ( (apex - right).flatLength() < 0.01f || Side(apex, left, rights[i]) < 0 )
			{
				right = rights[i];
				rightIndex = i;
			}
			else
			{
				corner = leftIndex;
				apex = left;
			}
		}
		if ( corner < 0 && Side(apex, left, lefts[i]) <= 0 )
		{
			if ( (apex - left).flatLength() < 0.01f || Side(apex, right, lefts[i]) > 0 )
			{
				left = lefts[i];
				leftIndex = i;
			}
			else
			{
				corner = rightIndex;
				apex = right;
			}
		}
		if ( corner < 0 )
			continue;
		if ( corner == (int)gatePolygons.size() ) // The goal itself
			break;

		int cornerPolygon = gatePolygons[corner];
		apex.z = polygons[cornerPolygon].heightAt(apex.x, apex.y);
		corners.push_back(Corner { apex, cornerPolygon, corner, false });
		left = right = apex;
		leftIndex = rightIndex = i = corner;
	}

	corners.push_back(Corner { to, ways.empty() ? polygon : ways.back().polygon, (int)gatePolygons.size(), false });

	// Where the way enters a polygon with another stance
	vector<Corner> stops(1, corners[0]);
	for ( size_t i = 1; i < corners.size(); i++ )
	{
		const Corner &last = corners[i - 1], &next = corners[i];
		for ( int gate = (last.gate + 1) | 1; gate < next.gate; gate += 2 )
		{
			const NavPolygon &into = polygons[gatePolygons[gate]];
			if ( into.type == polygons[gatePolygons[gate - 1]].type )
				continue;

			const NavPortal &portal = portals[ways[gate / 2].portal];
			float edge = PortalEdge(portal, into, gatePolygons[gate]);
			NavVec way = next.at - last.at, crossing;
			float length = portal.axis ? way.y : way.x;
			float part = fabsf(length) < 0.01f ? 0 : (edge - (portal.axis ? last.at.y : last.at.x)) / length;
			float along = portal.axis ? last.at.x + way.x * part : last.at.y + way.y * part;
			along = min(max(along, portal.low), portal.high);
			crossing = portal.axis ? NavVec(along, edge, 0) : NavVec(edge, along, 0);
			crossing.z = into.heightAt(crossing.x, crossing.y);
			stops.push_back(Corner { crossing, gatePolygons[gate], gate, true });
		}
		stops.push_back(next);
		if ( next.gate % 2 == 1 && next.gate < (int)gatePolygons.size() )
			stops.back().isStance = polygons[gatePolygons[next.gate]].type != polygons[gatePolygons[next.gate - 1]].type;
	}

	// The search picked the portals without seeing the whole way, so skip corners a straight walk can
	for ( size_t i = 0; i + 1 < stops.size(); )
	{
		NavPoint point = { stops[i].at, polygons[stops[i].polygon].type };
		points->push_back(point);
		size_t next = i + 1;
		while ( next + 1 < stops.size() && next < i + NAV_SMOOTH_POINTS && !stops[next].isStance )
			next++;
		while ( next > i + 1 && !canWalkStraight(stops[i].polygon, stops[i].at, stops[next].at) )
			next--;
		i = next;
	}
}

// Whether the line stays on polygons of the same stance
bool NavMesh::canWalkStraight(int polygon, const NavVec &from, const NavVec &to) const
{
	const float slack = 0.5f;
	int type = polygons[polygon].type;
	float dx = to.x - from.x, dy = to.y - from.y;
	float at = 0;
	for ( int step = 0; step < 1024; step++ )
	{
		const NavPolygon &p = polygons[polygon];
		if ( to.x >= p.minX - slack && to.x <= p.maxX + slack && to.y >= p.minY - slack && to.y <= p.maxY + slack )
			return fabsf(p.heightAt(to.x, to.y) - to.z) < 2 * NAV_STEP_HEIGHT;
		if ( p.type != type )
			return false;

		int next = -1;
		float nextAt = FLT_MAX;
		for ( int index : portalsOf[polygon] )
		{
			const NavPortal &portal = portals[index];
			bool isForward = portal.polygons[0] == polygon;
			float across = portal.axis ? dy : dx;
			if ( isForward ? across <= 0 : across >= 0 )
				continue;

			// Within the portal's range from one polygon's edge to the other's
			int other = portal.polygons[isForward];
			float start = portal.axis ? from.y : from.x;
			float share = (PortalEdge(portal, p, polygon) - start) / across;
			float otherShare = (PortalEdge(portal, polygons[other], other) - start) / across;
			float along = portal.axis ? from.x + dx * share : from.y + dy * share;
			float otherAlong = portal.axis ? from.x + dx * otherShare : from.y + dy * otherShare;
			if ( share < at - 0.001f || otherShare > 1.001f || share >= nextAt || min(along, otherAlong) < portal.low - slack || max(along, otherAlong) > portal.high + slack )
				continue;

			next = other;
			nextAt = share;
		}
		if ( next < 0 )
			return false;

		polygon = next;
		at = nextAt;
	}
	return false;
}
