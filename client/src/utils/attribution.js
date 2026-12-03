// First-touch campaign attribution: the utm_source / utm_campaign on the very
// first page this browser ever loaded. Saved once and never overwritten, so a
// later visit from a different link doesn't change who gets the credit.
const STORAGE_KEY = 'sitescope_attribution';

let memoryCopy = null;

/** Plain, short, lowercase — matches what the server accepts. */
function clean(value) {
  const cleaned = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 _.+-]/g, '')
    .slice(0, 80)
    .trim();
  return cleaned || null;
}

function readStored() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Call once at startup. Safe to call again; only the first call saves anything. */
export function captureAttribution() {
  if (memoryCopy) return memoryCopy;

  const stored = readStored();
  if (stored) {
    memoryCopy = stored;
    return memoryCopy;
  }

  const params = new URLSearchParams(window.location.search);
  memoryCopy = {
    utm_source: clean(params.get('utm_source')),
    utm_campaign: clean(params.get('utm_campaign')),
    landed_at: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryCopy));
  } catch {
    // Storage is blocked (private mode). The in-memory copy still covers this visit.
  }
  return memoryCopy;
}

/** Request headers carrying the first-touch values; empty when there were none. */
export function utmHeaders() {
  const { utm_source: source, utm_campaign: campaign } = captureAttribution();
  const headers = {};
  if (source) headers['X-Utm-Source'] = source;
  if (campaign) headers['X-Utm-Campaign'] = campaign;
  return headers;
}
