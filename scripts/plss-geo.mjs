/** Esri JSON polygon rings (outSR 4269) → GeoJSON. BLM outer rings are clockwise. */

export function closeRing(ring) {
  if (!ring.length) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, first];
}

/** Positive total means clockwise in the Esri ring test (x east, y north). */
export function ringIsClockwise(ring) {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const pt1 = ring[i];
    const pt2 = ring[i + 1];
    total += (pt2[0] - pt1[0]) * (pt2[1] + pt1[1]);
  }
  return total >= 0;
}

function bbox(ring) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [x, y] of ring) {
    if (x < west) west = x;
    if (x > east) east = x;
    if (y < south) south = y;
    if (y > north) north = y;
  }
  return { west, south, east, north };
}

function containsBBox(outer, inner) {
  return inner.west >= outer.west && inner.east <= outer.east
    && inner.south >= outer.south && inner.north <= outer.north;
}

/**
 * Convert an Esri polygon's rings to a GeoJSON Polygon or MultiPolygon.
 * Clockwise rings are exteriors. Counterclockwise rings are holes, assigned
 * to the smallest exterior whose box contains the hole.
 */
export function esriRingsToGeoJSON(rings) {
  const outers = [];
  const holes = [];
  for (const raw of rings) {
    if (!Array.isArray(raw) || raw.length < 4) continue;
    const ring = closeRing(raw.map((pair) => [Number(pair[0]), Number(pair[1])]));
    if (ring.length < 4) continue;
    if (ringIsClockwise(ring)) outers.push([ring]);
    else holes.push(ring);
  }
  if (!outers.length) {
    for (const hole of holes) outers.push([hole]);
    holes.length = 0;
  }
  const boxes = outers.map((poly) => bbox(poly[0]));
  for (const hole of holes) {
    const box = bbox(hole);
    let best = -1;
    let bestArea = Infinity;
    for (let i = 0; i < outers.length; i++) {
      if (!containsBBox(boxes[i], box)) continue;
      const area = (boxes[i].east - boxes[i].west) * (boxes[i].north - boxes[i].south);
      if (area < bestArea) {
        best = i;
        bestArea = area;
      }
    }
    if (best >= 0) outers[best].push(hole);
    else outers.push([hole]);
  }
  if (outers.length === 1) return { type: 'Polygon', coordinates: outers[0] };
  return { type: 'MultiPolygon', coordinates: outers };
}

export function firstCoordinate(geometry) {
  const coords = geometry?.coordinates;
  let node = coords;
  while (Array.isArray(node) && Array.isArray(node[0])) node = node[0];
  if (!Array.isArray(node) || node.length < 2) return null;
  return [Number(node[0]), Number(node[1])];
}

/** Reject Web Mercator meters stored as if they were degrees. */
export function assertDegrees(geometry) {
  const pair = firstCoordinate(geometry);
  if (!pair || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) {
    throw new Error('PLSS geometry has no coordinate');
  }
  if (Math.abs(pair[0]) > 180 || Math.abs(pair[1]) > 90) {
    throw new Error(`Expected NAD83 degrees, got ${pair[0]},${pair[1]}`);
  }
}
