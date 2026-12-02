const express = require('express');
const axios = require('axios');
const {
  getBoundingBox,
  latLngToWebMercator,
  bboxToWebMercatorEnvelope,
  polygonDistanceMeters,
} = require('../utils/geoUtils');

const router = express.Router();

const NWI_ENDPOINT =
  'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query';

// Shoreline lots often stop at the water's edge while the NWI outline sits a
// few feet out, so features within this distance are reported as adjacent.
const ADJACENT_FT = 100;
const FEET_PER_METER = 3.28084;
const METERS_PER_DEG_LNG_AT_EQUATOR = 111320;
const POINT_BUFFER_METERS = 200;

function normalizeWetlandFeature(feature) {
  const props = feature.properties || {};
  return {
    type: 'Feature',
    geometry: feature.geometry,
    properties: {
      ATTRIBUTE: props['Wetlands.ATTRIBUTE'] || props.ATTRIBUTE || null,
      WETLAND_TYPE: props['Wetlands.WETLAND_TYPE'] || props.WETLAND_TYPE || null,
      ACRES: props['Wetlands.ACRES'] ?? props.ACRES ?? null,
    },
  };
}

/**
 * Build an NWI query from parcel geometry when available.
 * A 1.5 km point buffer pulls in distant wetland polygons whose full geometry
 * paints across unrelated parcels — parcel-scoped queries avoid that.
 */
function buildNwiQuery(lat, lng, parsedGeometry) {
  // USGS rejects server-side buffers on some parcel polygons (400), so query a
  // padded bounding box and apply the exact 100 ft cutoff locally.
  if (parsedGeometry) {
    const bbox = getBoundingBox(parsedGeometry);
    const metersPerDegLng = METERS_PER_DEG_LNG_AT_EQUATOR * Math.cos((bbox.maxLat * Math.PI) / 180);
    const padDeg = (ADJACENT_FT / FEET_PER_METER / metersPerDegLng) * 1.1;
    return {
      geometry: JSON.stringify(bboxToWebMercatorEnvelope(bbox, padDeg)),
      geometryType: 'esriGeometryEnvelope',
      inSR: 3857,
    };
  }

  const merc = latLngToWebMercator(lat, lng);
  return {
    geometry: `${merc.x},${merc.y}`,
    geometryType: 'esriGeometryPoint',
    inSR: 3857,
    distance: POINT_BUFFER_METERS,
    units: 'esriSRUnit_Meter',
  };
}

/** Tag each feature as on the parcel or adjacent, dropping anything past ADJACENT_FT. */
function classifyByParcel(features, parsedGeometry) {
  if (!parsedGeometry) return features;

  return features
    .map(feature => {
      if (!feature.geometry) return null;
      const distanceFt = Math.round(
        polygonDistanceMeters(feature.geometry, parsedGeometry) * FEET_PER_METER
      );
      if (!(distanceFt <= ADJACENT_FT)) return null;
      return {
        ...feature,
        properties: {
          ...feature.properties,
          RELATION: distanceFt === 0 ? 'on_parcel' : 'adjacent',
          DISTANCE_FT: distanceFt,
        },
      };
    })
    .filter(Boolean);
}

function summarizeFeatures(features, parcelChecked) {
  const onParcel = parcelChecked
    ? features.filter(f => f.properties.RELATION === 'on_parcel')
    : features;
  const adjacent = parcelChecked
    ? features
      .filter(f => f.properties.RELATION === 'adjacent')
      .map(f => ({ type: f.properties.WETLAND_TYPE, distanceFt: f.properties.DISTANCE_FT }))
      .sort((a, b) => a.distanceFt - b.distanceFt)
    : [];

  const types = [...new Set(onParcel.map(f => f.properties?.WETLAND_TYPE).filter(Boolean))];
  const totalAcres = onParcel.reduce((sum, feature) => {
    const acres = feature.properties?.ACRES ? parseFloat(feature.properties.ACRES) : 0;
    return sum + (Number.isNaN(acres) ? 0 : acres);
  }, 0);

  return {
    features,
    count: onParcel.length,
    types,
    totalAcres: parseFloat(totalAcres.toFixed(2)),
    present: onParcel.length > 0,
    adjacent,
    adjacentFt: ADJACENT_FT,
    parcelChecked,
    source: 'National Wetlands Inventory',
  };
}

// Like FEMA, the USGS service sometimes drops connections from Render within a
// second. Retry those quickly; a genuinely slow response gets the full timeout
// once so the request finishes inside the client's 45 s limit.
const NWI_RETRY_DELAYS_MS = [750, 1500];
const NWI_TIMEOUT_MS = 25000;

function isQuickConnectionFailure(err) {
  if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') return false;
  return !err.response || err.response.status >= 500;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// POST keeps detailed parcel polygons out of the URL, which has a length limit.
async function queryNwi(params) {
  const body = new URLSearchParams({
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    returnGeometry: 'true',
    f: 'geojson',
    outSR: '4326',
    resultRecordCount: '50',
    ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])),
  });

  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await axios.post(NWI_ENDPOINT, body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: NWI_TIMEOUT_MS,
      });
      return response.data;
    } catch (err) {
      if (attempt >= NWI_RETRY_DELAYS_MS.length || !isQuickConnectionFailure(err)) throw err;
      console.warn(`[wetlands] NWI attempt ${attempt + 1} failed (${err.code || err.response?.status}), retrying`);
      await sleep(NWI_RETRY_DELAYS_MS[attempt]);
    }
  }
}

router.get('/', async (req, res) => {
  const { lat, lng, geometry } = req.query;

  if (!lat || !lng) {
    return res.status(400).json({ error: 'lat and lng are required' });
  }

  const latF = parseFloat(lat);
  const lngF = parseFloat(lng);

  let parsedGeometry = null;
  if (geometry) {
    try {
      parsedGeometry = JSON.parse(geometry);
    } catch {
      parsedGeometry = null;
    }
  }
  if (!['Polygon', 'MultiPolygon'].includes(parsedGeometry?.type)) parsedGeometry = null;
  const parcelChecked = Boolean(parsedGeometry);

  try {
    const data = await queryNwi(buildNwiQuery(latF, lngF, parsedGeometry));

    if (data.error) {
      console.error('[wetlands] API error:', data.error);
      return res.json({
        error: true,
        message: 'Wetlands service returned an error.',
        features: [],
        count: 0,
        types: [],
      });
    }

    const normalized = (data.features || []).map(normalizeWetlandFeature);
    const classified = classifyByParcel(normalized, parsedGeometry);

    return res.json(summarizeFeatures(classified, parcelChecked));
  } catch (err) {
    console.error('[wetlands] error:', err.code || err.response?.status, err.message);
    return res.json({
      error: true,
      message: 'National Wetlands Inventory data could not be retrieved.',
      features: [],
      count: 0,
      types: [],
    });
  }
});

module.exports = router;
