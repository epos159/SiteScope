/**
 * Convert a GeoJSON geometry object to WKT (Well-Known Text).
 * Handles Polygon and MultiPolygon.
 */
function geojsonToWkt(geometry) {
  if (!geometry) return null;

  const ringToWkt = ring =>
    '(' + ring.map(([lng, lat]) => `${lng} ${lat}`).join(', ') + ')';

  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates.map(ringToWkt);
    return `POLYGON(${rings.join(', ')})`;
  }

  if (geometry.type === 'MultiPolygon') {
    const polygons = geometry.coordinates.map(poly => {
      const rings = poly.map(ringToWkt);
      return `(${rings.join(', ')})`;
    });
    return `MULTIPOLYGON(${polygons.join(', ')})`;
  }

  return null;
}

/**
 * Calculate bounding box from any GeoJSON geometry.
 * Returns { minLng, minLat, maxLng, maxLat }
 */
function getBoundingBox(geometry) {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  // Track extremes in a loop: spreading every vertex into Math.min/max overflows
  // the call stack on large polygons such as river-length flood zones.
  function collect(coords) {
    if (typeof coords[0] === 'number') {
      if (coords[0] < minLng) minLng = coords[0];
      if (coords[0] > maxLng) maxLng = coords[0];
      if (coords[1] < minLat) minLat = coords[1];
      if (coords[1] > maxLat) maxLat = coords[1];
    } else {
      coords.forEach(collect);
    }
  }

  collect(geometry.coordinates);

  return { minLng, maxLng, minLat, maxLat };
}

/**
 * Approximate centroid of a GeoJSON Polygon or MultiPolygon.
 */
function getGeometryCentroid(geometry) {
  if (!geometry) return null;

  let ring;
  if (geometry.type === 'Polygon') {
    ring = geometry.coordinates[0];
  } else if (geometry.type === 'MultiPolygon') {
    ring = geometry.coordinates[0][0];
  } else {
    return null;
  }

  const points = ring.length > 1 ? ring.slice(0, -1) : ring;
  let lat = 0;
  let lng = 0;
  for (const [lngVal, latVal] of points) {
    lng += lngVal;
    lat += latVal;
  }

  return { lat: lat / points.length, lng: lng / points.length };
}

/**
 * Create a rectangular WKT POLYGON around a lat/lng point.
 * bufferDeg: degrees of buffer (0.002 ≈ ~200m)
 */
function pointToBufferWkt(lat, lng, bufferDeg = 0.002) {
  const w = lng - bufferDeg;
  const e = lng + bufferDeg;
  const s = lat - bufferDeg;
  const n = lat + bufferDeg;
  return `POLYGON((${w} ${s}, ${e} ${s}, ${e} ${n}, ${w} ${n}, ${w} ${s}))`;
}

/**
 * Build an Esri envelope JSON object from a bounding box with optional buffer.
 */
function bboxToEsriEnvelope(bbox, bufferDeg = 0) {
  return {
    xmin: bbox.minLng - bufferDeg,
    ymin: bbox.minLat - bufferDeg,
    xmax: bbox.maxLng + bufferDeg,
    ymax: bbox.maxLat + bufferDeg,
    spatialReference: { wkid: 4326 },
  };
}

/**
 * Convert a bounding box to a WKT POLYGON (useful for soil AOI queries).
 */
function bboxToWkt(bbox, bufferDeg = 0) {
  const w = bbox.minLng - bufferDeg;
  const e = bbox.maxLng + bufferDeg;
  const s = bbox.minLat - bufferDeg;
  const n = bbox.maxLat + bufferDeg;
  return `POLYGON((${w} ${s}, ${e} ${s}, ${e} ${n}, ${w} ${n}, ${w} ${s}))`;
}

/**
 * Convert GeoJSON Polygon/MultiPolygon to Esri JSON for REST geometry queries.
 */
function geojsonToEsriPolygon(geometry) {
  if (!geometry) return null;

  const spatialReference = { wkid: 4326 };

  if (geometry.type === 'Polygon') {
    return { rings: geometry.coordinates, spatialReference };
  }

  if (geometry.type === 'MultiPolygon') {
    // Use the largest polygon part for spatial queries.
    let best = geometry.coordinates[0];
    let bestArea = 0;
    for (const poly of geometry.coordinates) {
      const ring = poly[0];
      if (!ring?.length) continue;
      let area = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        area += (xj + xi) * (yj - yi);
      }
      area = Math.abs(area / 2);
      if (area > bestArea) {
        bestArea = area;
        best = poly;
      }
    }
    return { rings: best, spatialReference };
  }

  return null;
}

/**
 * Ray-casting point-in-polygon test for GeoJSON Polygon / MultiPolygon.
 */
function pointInPolygon(lat, lng, geometry) {
  if (!geometry) return false;

  const testRing = ring => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      const intersect =
        yi > lat !== yj > lat &&
        lng < ((xj - xi) * (lat - yi)) / (yj - yi + 0.0) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  if (geometry.type === 'Polygon') {
    return testRing(geometry.coordinates[0]);
  }

  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some(poly => testRing(poly[0]));
  }

  return false;
}

/**
 * Approximate polygon area in square degrees (for relative size comparisons).
 */
function getPolygonArea(geometry) {
  if (!geometry) return 0;

  const ringArea = ring => {
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      area += (xj + xi) * (yj - yi);
    }
    return Math.abs(area / 2);
  };

  if (geometry.type === 'Polygon') {
    return ringArea(geometry.coordinates[0]);
  }

  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.reduce((sum, poly) => sum + ringArea(poly[0]), 0);
  }

  return 0;
}

/**
 * Convert WGS84 lat/lng to Web Mercator (EPSG:3857).
 */
function latLngToWebMercator(lat, lng) {
  const x = (lng * 20037508.34) / 180;
  const y =
    (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180)) *
    (20037508.34 / 180);
  return { x, y };
}

/**
 * Convert GeoJSON Polygon/MultiPolygon to an Esri polygon in Web Mercator.
 */
function geojsonToWebMercatorPolygon(geometry) {
  const esri = geojsonToEsriPolygon(geometry);
  if (!esri) return null;

  return {
    rings: esri.rings.map(ring =>
      ring.map(([lng, lat]) => {
        const merc = latLngToWebMercator(lat, lng);
        return [merc.x, merc.y];
      })
    ),
    spatialReference: { wkid: 3857 },
  };
}

/**
 * Build a Web Mercator envelope from a WGS84 bounding box.
 */
function bboxToWebMercatorEnvelope(bbox, bufferDeg = 0) {
  const sw = latLngToWebMercator(bbox.minLat - bufferDeg, bbox.minLng - bufferDeg);
  const ne = latLngToWebMercator(bbox.maxLat + bufferDeg, bbox.maxLng + bufferDeg);
  return {
    xmin: sw.x,
    ymin: sw.y,
    xmax: ne.x,
    ymax: ne.y,
    spatialReference: { wkid: 3857 },
  };
}

function polygonParts(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

const METERS_PER_DEG_LAT = 110540;

/** Project polygon parts to local planar meters — accurate at parcel scale. */
function projectParts(parts, originLat) {
  const metersPerDegLng = 111320 * Math.cos((originLat * Math.PI) / 180);
  return parts.map(rings =>
    rings.map(ring => ring.map(([lng, lat]) => [lng * metersPerDegLng, lat * METERS_PER_DEG_LAT]))
  );
}

function ringContains(ring, [x, y]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the exterior ring and outside every hole (e.g. islands in a lake). */
function partsContain(parts, point) {
  return parts.some(([outer, ...holes]) =>
    ringContains(outer, point) && !holes.some(hole => ringContains(hole, point))
  );
}

function orientation([ax, ay], [bx, by], [cx, cy]) {
  const value = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  return Math.abs(value) < 1e-9 ? 0 : Math.sign(value);
}

function withinBox([ax, ay], [bx, by], [px, py]) {
  return Math.min(ax, bx) <= px && px <= Math.max(ax, bx)
    && Math.min(ay, by) <= py && py <= Math.max(ay, by);
}

function segmentsCross(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && withinBox(a, b, c))
    || (o2 === 0 && withinBox(a, b, d))
    || (o3 === 0 && withinBox(c, d, a))
    || (o4 === 0 && withinBox(c, d, b));
}

function pointSegmentDistance([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function segmentsOf(parts) {
  const segments = [];
  for (const rings of parts) {
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) segments.push([ring[i - 1], ring[i]]);
    }
  }
  return segments;
}

/**
 * Shortest distance in meters between two GeoJSON Polygon/MultiPolygon
 * geometries; 0 when they overlap or touch.
 */
function polygonDistanceMeters(geomA, geomB) {
  const rawA = polygonParts(geomA);
  const rawB = polygonParts(geomB);
  const originLat = rawB[0]?.[0]?.[0]?.[1] ?? rawA[0]?.[0]?.[0]?.[1];
  if (originLat == null || !rawA.length) return Infinity;

  const partsA = projectParts(rawA, originLat);
  const partsB = projectParts(rawB, originLat);
  const segmentsA = segmentsOf(partsA);
  const segmentsB = segmentsOf(partsB);

  if (partsA.some(rings => partsContain(partsB, rings[0][0]))) return 0;
  if (partsB.some(rings => partsContain(partsA, rings[0][0]))) return 0;

  let best = Infinity;
  for (const [a1, a2] of segmentsA) {
    for (const [b1, b2] of segmentsB) {
      if (segmentsCross(a1, a2, b1, b2)) return 0;
      best = Math.min(
        best,
        pointSegmentDistance(a1, b1, b2),
        pointSegmentDistance(b1, a1, a2)
      );
    }
  }
  return best;
}

/** True when a lng/lat point is inside a Polygon/MultiPolygon, honoring holes. */
function polygonContainsPoint(geometry, lng, lat) {
  return partsContain(polygonParts(geometry), [lng, lat]);
}

/**
 * Turn Esri polygon rings into GeoJSON. Esri uses clockwise outer rings and
 * counter-clockwise holes, and one feature can hold several outer rings, so
 * rings can't just be treated as "first is outer, rest are holes".
 */
function esriRingsToGeometry(rings) {
  if (!rings?.length) return null;

  const isClockwise = ring => {
    let sum = 0;
    for (let i = 1; i < ring.length; i++) {
      sum += (ring[i][0] - ring[i - 1][0]) * (ring[i][1] + ring[i - 1][1]);
    }
    return sum > 0;
  };

  const polygons = [];
  const holes = [];
  for (const ring of rings) {
    if (ring.length < 4) continue;
    if (isClockwise(ring)) polygons.push([ring]);
    else holes.push(ring);
  }

  for (const hole of holes) {
    const owner = polygons.find(poly => ringContains(poly[0], hole[0]));
    if (owner) owner.push(hole);
    else polygons.push([hole]);
  }

  if (!polygons.length) return null;
  return polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] }
    : { type: 'MultiPolygon', coordinates: polygons };
}

module.exports = {
  polygonContainsPoint,
  esriRingsToGeometry,
  geojsonToWkt,
  geojsonToEsriPolygon,
  geojsonToWebMercatorPolygon,
  getBoundingBox,
  getGeometryCentroid,
  pointInPolygon,
  getPolygonArea,
  pointToBufferWkt,
  bboxToEsriEnvelope,
  bboxToWebMercatorEnvelope,
  bboxToWkt,
  latLngToWebMercator,
  polygonDistanceMeters,
};
