#ifndef _NAVMESH_BAKE_HPP_
#define _NAVMESH_BAKE_HPP_

#include "navmesh.hpp"

// Builds the mesh of the running map from its spawn points and `seeds`. Blocks the server for up to minutes.
bool BakeNavMesh(const std::vector<NavVec> &seeds, NavMesh *mesh);

#endif
