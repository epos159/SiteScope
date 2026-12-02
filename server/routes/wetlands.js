const express = require('express');
const axios = require('axios');
const {
  getBoundingBox,
  latLngToWebMercator,
  geojsonToWebMercatorPolygon,
  bboxToWebMercatorEnvelope,
  geometriesIntersect,
} = require('../utils/geoUtils');

const router = express.Router();

const NWI_ENDPOINT =
  'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query';

const PARCEL_BUFFER_DEG = 0.0005;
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
  if (parsedGeometry) {
    const polygon = geojsonToWebMercatorPolygon(parsedGeometry);
    if (polygon) {
      return {
        geometry: JSON.stringify(polygon),
        geometryType: 'esriGeometryPolygon',
        inSR: 3857,
      };
    }

    try {
      const envelope = bboxToWebMercatorEnvelope(
        getBoundingBox(parsedGeometry),
        PARCEL_BUFFER_DEG
      );
      return {
        geometry: JSON.stringify(envelope),
        geometryType: 'esriGeometryEnvelope',
        inSR: 3857,
      };
    } catch {
      // Fall through to buffered point query.
    }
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

function filterToParcel(features, parsedGeometry) {
  if (!parsedGeometry) return features;
  return features.filter(
    feature => feature.geometry && geometriesIntersect(feature.geometry, parsedGeometry)
  );
}

function summarizeFeatures(features) {
  const types = [...new Set(features.map(f => f.properties?.WETLAND_TYPE).filter(Boolean))];
  const totalAcres = features.reduce((sum, feature) => {
    const acres = feature.properties?.ACRES ? parseFloat(feature.properties.ACRES) : 0;
    return sum + (Number.isNaN(acres) ? 0 : acres);
  }, 0);

  return {
    features,
    count: features.length,
    types,
    totalAcres: parseFloat(totalAcres.toFixed(2)),
    present: features.length > 0,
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

    if (!data.features || data.features.length === 0) {
      return res.json({
        features: [],
        count: 0,
        types: [],
        present: false,
        source: 'National Wetlands Inventory',
      });
    }

    const normalized = data.features.map(normalizeWetlandFeature);
    const parcelFeatures = filterToParcel(normalized, parsedGeometry);

    return res.json(summarizeFeatures(parcelFeatures));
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
