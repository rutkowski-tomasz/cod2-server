#ifndef _NAVMESH_HPP_
#define _NAVMESH_HPP_

#include <math.h>
#include <stdint.h>
#include <string>
#include <vector>

// How a bot covers the way to the next point of its path. Bits, so a search can leave several out;
// a game mode can use the bits from 64 up for its own links.
enum NavType
{
	NAV_WALK = 1, // Also off a ledge
	NAV_CROUCH = 2,
	NAV_PRONE = 4,
	NAV_LADDER = 8,
	NAV_JUMP = 16,
	NAV_MANTLE = 32,
};

struct NavVec
{
	float x, y, z;
	NavVec() : x(0), y(0), z(0) {}
	NavVec(float x, float y, float z) : x(x), y(y), z(z) {}
	explicit NavVec(const float *v) : x(v[0]), y(v[1]), z(v[2]) {}
	NavVec operator+(const NavVec &o) const { return NavVec(x + o.x, y + o.y, z + o.z); }
	NavVec operator-(const NavVec &o) const { return NavVec(x - o.x, y - o.y, z - o.z); }
	NavVec operator*(float s) const { return NavVec(x * s, y * s, z * s); }
	float length() const { return sqrtf(x * x + y * y + z * z); }
	float flatLength() const { return sqrtf(x * x + y * y); }
};

// A rectangle of floor a player's origin can be anywhere in, in the tallest stance that fits there
struct NavPolygon
{
	float minX, minY, maxX, maxY;
	float z, slopeX, slopeY; // Height at the min corner, rise per unit
	int32_t type;            // NAV_WALK, NAV_CROUCH or NAV_PRONE

	float heightAt(float x, float y) const { return z + (x - minX) * slopeX + (y - minY) * slopeY; }
};

// The line two polygons share. polygons[0] is on its low side along `axis` (0 = x, 1 = y).
struct NavPortal
{
	int32_t polygons[2];
	int32_t axis;
	float at;        // Position on `axis`
	float low, high; // Range on the other axis
};

// A one-way crossing between polygons. A player gets from `from` to `takeoff` and starts the move there. They
// differ only when the jump needs a run-up, or starts partway up a ladder.
struct NavLink
{
	NavVec from, takeoff, to;
	int32_t type;
	float cost; // In units of running
	int32_t polygons[2];

	// Up a ladder to the takeoff and off it there, so a path has the bit of a ladder next to that of the jump
	bool isLeap() const { return takeoff.z > from.z + 36; }
	int types() const { return isLeap() ? type | NAV_LADDER : type; }
};

struct NavPoint
{
	NavVec origin;
	int type; // Of the way to the next point
};

class NavMesh
{
public:
	std::vector<NavPolygon> polygons;
	std::vector<NavPortal> portals;
	std::vector<NavLink> links; // Found by the bake
	std::vector<NavLink> addedLinks; // From the links file and scripts; type 0 once removed

	bool read(const std::string &data);
	std::string write() const;
	// Reads the lines of a links file, returns the number of the first bad line or 0
	int readLinks(const std::string &text, std::vector<NavLink> *out) const;

	void prepare(); // After the vectors were filled
	void addBakedLink(const NavLink &link);
	bool addLink(NavLink link); // Finds the polygons and, when negative, the cost
	bool removeAddedLink(int index);

	int findPolygon(const NavVec &origin, NavVec *closest) const;
	// Leaves out links with a type in skipTypes. Stops early once the way costs more than maxCost.
	bool findPath(const NavVec &from, const NavVec &to, int skipTypes, std::vector<NavPoint> *points, float *cost, float maxCost = INFINITY);
	bool canWalkStraight(int polygon, const NavVec &from, const NavVec &to) const;

	static float costScale(int type);

private:
	struct Way // Out of a polygon: over a portal or a link
	{
		int portal;
		const NavLink *link;
		int polygon;
	};

	struct Visit
	{
		unsigned int search;
		bool closed;
		float cost;
		NavVec at;
		int parent;
		Way way;
	};

	struct Shortcut // A link cheaper than its length, which the search estimate has to allow for
	{
		const NavLink *link;
		float rest;
	};

	std::vector<std::vector<int> > portalsOf;
	std::vector<std::vector<int> > linksOf;
	std::vector<std::vector<int> > addedLinksOf;
	std::vector<Visit> visits;
	unsigned int search;

	int bucketsX, bucketsY;
	float bucketsMinX, bucketsMinY;
	std::vector<std::vector<int> > buckets;

	void prepareLinks();
	std::vector<Shortcut> findShortcuts(const NavVec &goal, int skipTypes) const;
	void buildPoints(int goalPolygon, const NavVec &goal, std::vector<NavPoint> *points) const;
	void walkSection(const std::vector<Way> &ways, int polygon, const NavVec &from, const NavVec &to, std::vector<NavPoint> *points) const;
};

#endif
