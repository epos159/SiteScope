import axios from 'axios';
import { utmHeaders } from '../utils/attribution';

const BASE = import.meta.env.VITE_API_URL || '/api';

let authTokenProvider = null;

/** Called with the signed-in user's ID token, or null for a guest. */
export function setAuthTokenProvider(provider) {
  authTokenProvider = provider;
}

async function authConfig(options = {}) {
  const headers = { ...(options.headers || {}) };
  if (authTokenProvider) {
    const token = await authTokenProvider();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return { ...options, headers };
}

function withSignal(options = {}) {
  const { signal, ...rest } = options;
  return signal ? { ...rest, signal } : rest;
}

/**
 * Ping the server health endpoint to wake a sleeping Render free-tier instance.
 * Fire-and-forget — errors are intentionally swallowed.
 */
export function pingServer() {
  const healthUrl = BASE.replace(/\/api$/, '/health');
  axios.get(healthUrl, { timeout: 60000 }).catch(() => {});
}

/**
 * Geocode a Pennsylvania address.
 * Returns { lat, lng, displayName, county, countyKey, state, municipality }
 * Timeout is generous (45 s) to survive a Render free-tier cold start (~30 s).
 */
export async function geocode(address, options = {}) {
  const { data } = await axios.get(`${BASE}/geocode`, withSignal({
    params: { address },
    timeout: 45000,
    ...options,
  }));
  return data;
}

/**
 * Address autocomplete suggestions for the search bar, sourced from county parcel records.
 * Returns { suggestions: [{ address, detail, countyKey, parcelId, lat, lng, municipality }] }
 */
export async function suggestAddresses(query, options = {}) {
  const { data } = await axios.get(`${BASE}/address-suggest`, withSignal({
    params: { q: query },
    // County GIS can be slow; keep this above the server suggest timeout.
    timeout: 20000,
    ...options,
  }));
  return data;
}

function isRetryable(err) {
  if (axios.isCancel(err) || err?.code === 'ERR_CANCELED') return false;
  return !err.response || err.response.status >= 500;
}

/**
 * Fetch parcel data for a geocoded point, or an exact parcel when parcelId is known.
 * Retries once on timeout/network errors (e.g. Render waking up or a slow county server).
 * Returns { supported, feature, neighbors, message?, error? }
 */
export async function getParcels({ lat, lng, countyKey, address, parcelId }, options = {}) {
  const params = { lat, lng, countyKey };
  if (address) params.address = address;
  if (parcelId) params.parcelId = parcelId;
  const request = async () => axios.get(`${BASE}/parcels`, withSignal(await authConfig({
    params,
    // First-touch campaign values ride along so the server can credit the search.
    headers: utmHeaders(),
    timeout: 45000,
    ...options,
  })));

  let first;
  try {
    ({ data: first } = await request());
  } catch (err) {
    if (!isRetryable(err)) throw err;
  }
  if (first && !first.error) return first;

  try {
    const { data } = await request();
    return data;
  } catch (err) {
    if (first) return first;
    throw err;
  }
}

/**
 * Fetch FEMA flood zone data for a point/geometry.
 * geometry: optional GeoJSON geometry object — when provided the server queries
 * the full parcel bbox so all flood zones on the lot are returned, not just the
 * zone at the geocoded centroid.
 * Returns { zone (at parcel center), headlineZone (highest risk on parcel), sfhaStatus
 * ('yes'|'partial'|'undetermined'|'no'), sfhaPercent, description, sfha, allZones,
 * firmPanel, femaMapLink, features, error? }
 */
export async function getFlood(lat, lng, geometry, options = {}) {
  const params = { lat, lng };
  if (geometry) params.geometry = JSON.stringify(geometry);
  const { data } = await axios.get(`${BASE}/flood`, withSignal(await authConfig({
    params,
    timeout: 55000,
    ...options,
  })));
  return data;
}

/**
 * Fetch NRCS soil data for a point/geometry.
 * geometry: optional GeoJSON geometry object (will be serialized)
 * Returns { mapUnits, error? }
 */
export async function getSoil(lat, lng, geometry, options = {}) {
  const params = { lat, lng };
  if (geometry) params.geometry = JSON.stringify(geometry);
  const { data } = await axios.get(`${BASE}/soil`, withSignal(await authConfig({
    params,
    timeout: 70000,
    ...options,
  })));
  return data;
}

/**
 * Fetch USGS elevation statistics for a point/geometry.
 * Returns { minElevationFt, maxElevationFt, elevationRangeFt, estimatedMaxSlopePct, hasSteepSlopes, error? }
 */
export async function getElevation(lat, lng, geometry, options = {}) {
  const params = { lat, lng };
  if (geometry) params.geometry = JSON.stringify(geometry);
  const { data } = await axios.get(`${BASE}/elevation`, withSignal(await authConfig({
    params,
    timeout: 25000,
    ...options,
  })));
  return data;
}

/**
 * Fetch National Wetlands Inventory data for a point/geometry.
 * geometry: optional GeoJSON geometry object — when provided the server queries
 * wetlands on the parcel or within 100 ft of it instead of a 1.5 km radius.
 * Returns { features, count, types, totalAcres, present, adjacent, adjacentFt, parcelChecked, error? }
 */
export async function getWetlands(lat, lng, geometry, options = {}) {
  const params = { lat, lng };
  if (geometry) params.geometry = JSON.stringify(geometry);
  const { data } = await axios.get(`${BASE}/wetlands`, withSignal(await authConfig({
    params,
    timeout: 45000,
    ...options,
  })));
  return data;
}

function filenameFromDisposition(header) {
  const match = /filename="?([^";]+)"?/i.exec(header || '');
  return match ? match[1] : null;
}

/**
 * Download a CAD-ready DXF (PA State Plane South, US ft) of the parcel, adjoiners,
 * flood zones and wetlands. Saves straight to the browser's downloads — no share sheet.
 */
export async function downloadDxf({ countyKey, parcelId, neighbors = [], address }) {
  let response;
  try {
    response = await axios.get(`${BASE}/export/dxf`, await authConfig({
      params: { countyKey, parcelId, neighbors: neighbors.join(','), address },
      responseType: 'blob',
      timeout: 90000,
    }));
  } catch (err) {
    const blob = err.response?.data;
    if (blob instanceof Blob) {
      const message = await blob.text().then(t => JSON.parse(t).error).catch(() => null);
      if (message) throw new Error(message);
    }
    throw err;
  }

  const filename =
    filenameFromDisposition(response.headers['content-disposition']) ||
    `SiteScope_${String(parcelId).replace(/[^a-z0-9]+/gi, '_')}.dxf`;
  const url = URL.createObjectURL(new Blob([response.data], { type: 'application/dxf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** { configured, active, comped? } for the signed-in user. Guests are not billed. */
export async function billingStatus(sessionId) {
  const { data } = await axios.get(`${BASE}/billing/status`, await authConfig({
    params: sessionId ? { session_id: sessionId } : undefined,
    timeout: 20000,
  }));
  return data;
}

/**
 * Tell the server a new account was just created, with the first-visit campaign.
 * Takes the fresh ID token directly because it is sent right after sign-up.
 * Best effort: a failure here must never get in the way of signing up.
 */
export async function reportSignup(token) {
  try {
    await axios.post(`${BASE}/stats/signup`, null, {
      headers: { ...utmHeaders(), Authorization: `Bearer ${token}` },
      timeout: 15000,
    });
  } catch {
    // Stats only.
  }
}

/** Admin only: search and signup totals for the last 7 and 30 days. */
export async function getAdminStats() {
  const { data } = await axios.get(`${BASE}/stats/summary`, await authConfig({ timeout: 30000 }));
  return data;
}

/** Stripe Checkout URL for the $30/month plan. */
export async function startCheckout() {
  const { data } = await axios.post(`${BASE}/billing/checkout`, null, await authConfig({
    timeout: 20000,
  }));
  return data;
}

/** Stripe Customer Portal URL for card updates and cancellation. */
export async function openBillingPortal() {
  const { data } = await axios.post(`${BASE}/billing/portal`, null, await authConfig({
    timeout: 20000,
  }));
  return data;
}
