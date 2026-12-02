const express = require('express');
const axios = require('axios');
const {
  getBoundingBox,
  bboxToEsriEnvelope,
  esriRingsToGeometry,
  polygonContainsPoint,
  polygonDistanceMeters,
} = require('../utils/geoUtils');

const router = express.Router();

const FEMA_ENDPOINT =
  'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query';

// FIRM_PAN and PANEL_TYP are not valid on layer 28 — requesting them causes a 400.
const FEMA_OUT_FIELDS = 'FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE,LEN_UNIT';

const ZONE_DESCRIPTIONS = {
  A:   '1% Annual Chance Flood (No BFE Determined)',
  AE:  '1% Annual Chance Flood with Base Flood Elevations',
  AH:  '1% Annual Chance Shallow Flooding — Ponding',
  AO:  '1% Annual Chance Shallow Flooding — Sheet Flow',
  AR:  'Special Flood Hazard Area — Federal Restoration Project',
  A99: '1% Flood Hazard Protected by Certified Levee',
  VE:  'Coastal High Hazard Area with Base Flood Elevations',
  V:   'Coastal High Hazard Area (No BFE Determined)',
  X:   'Area of Minimal Flood Hazard (0.2% Annual Chance)',
  D:   'Possible Flood Hazard — Undetermined',
};

function femaMapLink(lat, lng) {
  return `https://msc.fema.gov/portal/search?AddressQuery=${encodeURIComponent(`${lat},${lng}`)}`;
}

function normalizeBfe(value) {
  if (value == null || value === '' || Number(value) === -9999) return null;
  return value;
}

/**
 * Convert Esri JSON feature to a GeoJSON-compatible feature.
 */
function esriToGeoJSON(feature) {
  const rings = feature.geometry?.rings;
  if (!rings) return null;
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: rings },
    properties: feature.attributes || {},
  };
}

/**
 * Build an Esri envelope from parcel geometry, or a small buffered point fallback.
 * Using an envelope instead of a point returns ALL flood zone polygons that touch
 * the parcel — not just the one polygon that happens to contain the centroid.
 */
function buildQueryEnvelope(lat, lng, parsedGeometry) {
  if (parsedGeometry) {
    try {
      const bbox = getBoundingBox(parsedGeometry);
      // Small buffer so polygons that share a boundary with the parcel edge are included.
      return bboxToEsriEnvelope(bbox, 0.0005);
    } catch {
      // Fall through to point buffer.
    }
  }
  // ~200 m buffer around geocoded centroid when no parcel geometry is available.
  const buf = 0.002;
  return {
    xmin: lng - buf, ymin: lat - buf,
    xmax: lng + buf, ymax: lat + buf,
    spatialReference: { wkid: 4326 },
  };
}

// hazards.fema.gov intermittently drops connections during the TLS handshake,
// failing in under a second. Retry those quickly; a genuine slow response
// still gets the full timeout, and isn't retried so the client's 55 s limit holds.
const FEMA_RETRY_DELAYS_MS = [750, 1500, 3000];

function isQuickConnectionFailure(err) {
  if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') return false;
  return !err.response || err.response.status >= 500;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function queryFema(envelopeJson, returnGeometry) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await axios.get(FEMA_ENDPOINT, {
        params: {
          geometry: envelopeJson,
          geometryType: 'esriGeometryEnvelope',
          inSR: 4326,
          spatialRel: 'esriSpatialRelIntersects',
          outFields: FEMA_OUT_FIELDS,
          returnGeometry,
          outSR: 4326,
          resultRecordCount: 50,
          f: 'json',
        },
        timeout: 45000,
      });
      return response.data;
    } catch (err) {
      if (attempt >= FEMA_RETRY_DELAYS_MS.length || !isQuickConnectionFailure(err)) throw err;
      console.warn(`[flood] FEMA attempt ${attempt + 1} failed (${err.code || err.response?.status}), retrying`);
      await sleep(FEMA_RETRY_DELAYS_MS[attempt]);
    }
  }
}

// Highest risk first. Unmapped or unrecognized zones rank with D (undetermined),
// so they never read as safer than a known zone.
const RISK_ORDER = ['VE', 'V', 'AE', 'AO', 'AH', 'A', 'AR', 'A99', 'D', 'X'];
const SFHA_ZONES = new Set(['A', 'AE', 'AH', 'AO', 'AR', 'A99', 'V', 'VE']);

function riskRank(zone) {
  const index = RISK_ORDER.indexOf(zone);
  return index === -1 ? RISK_ORDER.indexOf('D') : index;
}

function isSfha(attrs) {
  return attrs?.SFHA_TF === 'T' || SFHA_ZONES.has(attrs?.FLD_ZONE);
}

function boxesOverlap(a, b) {
  return a.minLng <= b.maxLng && a.maxLng >= b.minLng
    && a.minLat <= b.maxLat && a.maxLat >= b.minLat;
}

// Esri polygons into analysis records: attributes plus GeoJSON geometry and bbox.
function toRecord(feature) {
  const geometry = esriRingsToGeometry(feature.geometry?.rings);
  return {
    attrs: feature.attributes || {},
    geometry,
    bbox: geometry ? getBoundingBox(geometry) : null,
  };
}

const SFHA_SAMPLE_GRID = 80;

/**
 * Share of the parcel inside any SFHA polygon, 0-1. Samples a grid of points
 * across the parcel rather than clipping polygons — good to a few percent,
 * which is plenty for a screening figure.
 */
function sfhaShareOfParcel(sfhaRecords, parcelGeometry) {
  const box = getBoundingBox(parcelGeometry);
  const n = SFHA_SAMPLE_GRID;
  let inside = 0;
  let hits = 0;

  for (let i = 0; i < n; i++) {
    const lng = box.minLng + ((i + 0.5) / n) * (box.maxLng - box.minLng);
    for (let j = 0; j < n; j++) {
      const lat = box.minLat + ((j + 0.5) / n) * (box.maxLat - box.minLat);
      if (!polygonContainsPoint(parcelGeometry, lng, lat)) continue;
      inside += 1;
      const inSfha = sfhaRecords.some(r =>
        lng >= r.bbox.minLng && lng <= r.bbox.maxLng
        && lat >= r.bbox.minLat && lat <= r.bbox.maxLat
        && polygonContainsPoint(r.geometry, lng, lat)
      );
      if (inSfha) hits += 1;
    }
  }

  return inside ? { share: hits / inside, hits } : null;
}

const byRisk = (a, b) => riskRank(a.attrs.FLD_ZONE) - riskRank(b.attrs.FLD_ZONE);

/**
 * Decide what the card should say. Zones come from polygons that actually
 * overlap the parcel — not just the zone under one point — so a lot that is
 * mostly Zone X but partly Zone AE is never reported as clear.
 *
 * sfhaStatus: 'yes' (point is in an SFHA), 'partial' (SFHA elsewhere on the lot),
 * 'undetermined' (zone D / unmapped / no usable geometry), or 'no'.
 */
function analyzeFlood(records, lat, lng, parcelGeometry) {
  const usable = records.filter(r => r.geometry);
  if (!usable.length) {
    return { sfhaStatus: 'undetermined', pointRecord: null, headline: null, parcelZones: [], sfhaPercent: null };
  }

  const pointRecord = usable
    .filter(r => polygonContainsPoint(r.geometry, lng, lat))
    .sort(byRisk)[0] || null;

  const parcelBox = parcelGeometry ? getBoundingBox(parcelGeometry) : null;
  const onParcel = parcelGeometry
    ? usable.filter(r =>
      boxesOverlap(r.bbox, parcelBox)
      && polygonDistanceMeters(r.geometry, parcelGeometry) === 0
    )
    : (pointRecord ? usable.filter(r => polygonContainsPoint(r.geometry, lng, lat)) : []);

  const ranked = [...onParcel].sort(byRisk);
  const sfhaRecords = ranked.filter(r => isSfha(r.attrs));
  const parcelZones = [...new Set(ranked.map(r => r.attrs.FLD_ZONE).filter(Boolean))];
  const headline = ranked[0] || null;

  let sfhaStatus = 'no';
  if (sfhaRecords.length) {
    sfhaStatus = pointRecord && isSfha(pointRecord.attrs) ? 'yes' : 'partial';
  } else if (ranked.some(r => r.attrs.FLD_ZONE !== 'X')) {
    sfhaStatus = 'undetermined';
  }

  let sfhaPercent = null;
  if (parcelGeometry && sfhaRecords.length) {
    const sample = sfhaShareOfParcel(sfhaRecords, parcelGeometry);
    if (sample) sfhaPercent = Math.round(sample.share * 100);
  }

  return { sfhaStatus, pointRecord, headline, parcelZones, sfhaPercent };
}

router.get('/', async (req, res) => {
  const { lat, lng, geometry } = req.query;

  if (!lat || !lng) {
    return res.status(400).json({ error: 'lat and lng are required' });
  }

  const latF = parseFloat(lat);
  const lngF = parseFloat(lng);
  const mapLink = femaMapLink(latF, lngF);

  let parsedGeometry = null;
  if (geometry) {
    try { parsedGeometry = JSON.parse(geometry); } catch { /* ignore */ }
  }

  const envelope = buildQueryEnvelope(latF, lngF, parsedGeometry);
  const envelopeJson = JSON.stringify(envelope);

  try {
    let data = await queryFema(envelopeJson, true);

    if (data.error) {
      console.warn('[flood] geometry query failed, retrying without geometry:', data.error.message);
      data = await queryFema(envelopeJson, false);
    }

    if (data.error) {
      console.error('[flood] API error:', data.error);
      return res.json({
        error: true,
        message: `FEMA API error: ${data.error.message || 'Unknown error'}`,
        zone: null,
        features: [],
        femaMapLink: mapLink,
      });
    }

    if (!data.features || data.features.length === 0) {
      return res.json({
        zone: 'X',
        headlineZone: 'X',
        description: 'Area of Minimal Flood Hazard — No FEMA flood hazard features found at this location.',
        sfha: false,
        sfhaStatus: 'no',
        allZones: [],
        sfhaPercent: null,
        firmPanel: null,
        femaMapLink: mapLink,
        features: [],
        source: 'FEMA National Flood Hazard Layer',
      });
    }

    const geojsonFeatures = data.features.map(esriToGeoJSON).filter(Boolean);

    // Only send SFHA (Special Flood Hazard Area) polygons to the map overlay.
    // Zone X polygons cover entire regions and swamp the aerial view. Their
    // absence from the overlay correctly implies "outside the hazard area."
    const mapFeatures = geojsonFeatures.filter(f => f.properties?.SFHA_TF === 'T');

    const analysis = analyzeFlood(
      data.features.map(toRecord),
      latF,
      lngF,
      ['Polygon', 'MultiPolygon'].includes(parsedGeometry?.type) ? parsedGeometry : null
    );
    const { sfhaStatus, pointRecord, headline, parcelZones, sfhaPercent } = analysis;

    // The headline describes the highest-risk zone on the parcel; `zone` stays
    // the zone under the query point (the parcel's center) for reference.
    const headlineAttrs = headline?.attrs || {};
    const headlineZone = headlineAttrs.FLD_ZONE || null;
    const zone = pointRecord?.attrs.FLD_ZONE || null;

    return res.json({
      zone,
      headlineZone: headlineZone || zone || (sfhaStatus === 'no' ? 'X' : 'Unknown'),
      zoneSubtype: headlineAttrs.ZONE_SUBTY || null,
      sfha: sfhaStatus === 'yes' || sfhaStatus === 'partial',
      sfhaStatus,
      sfhaPercent,
      staticBfe: normalizeBfe(headlineAttrs.STATIC_BFE),
      lenUnit: headlineAttrs.LEN_UNIT || 'ft',
      firmPanel: null,
      panelType: null,
      description: headlineZone
        ? ZONE_DESCRIPTIONS[headlineZone] || headlineAttrs.ZONE_SUBTY || `Flood Zone ${headlineZone}`
        : sfhaStatus === 'no'
          ? 'Area of Minimal Flood Hazard — no FEMA flood hazard features found on this parcel.'
          : 'Flood zone could not be determined for this parcel.',
      allZones: parcelZones,
      femaMapLink: mapLink,
      features: mapFeatures,
      source: 'FEMA National Flood Hazard Layer',
    });
  } catch (err) {
    console.error('[flood] error:', err.message);
    return res.json({
      error: true,
      message: 'FEMA flood zone data could not be retrieved. The FEMA service may be temporarily unavailable.',
      zone: null,
      features: [],
      femaMapLink: mapLink,
    });
  }
});

module.exports = router;
