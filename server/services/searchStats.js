const crypto = require('crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { firebaseConfigured, firestore } = require('./firebaseAdmin');

/**
 * Simple first-party search tracking.
 *
 * searchStats/{auto}   ts, county, userType ('anonymous' | 'logged_in'),
 *                      utmSource, utmCampaign, visitor (anonymous searches only)
 * signupStats/{visitor} ts, utmSource, utmCampaign — one row per new account
 *
 * Deliberately NOT stored: IP addresses, the address or parcel that was searched,
 * emails, or raw Firebase user ids. `visitor` is a one-way hash of the anonymous
 * Firebase id, used only to count unique anonymous visitors.
 */
const SEARCHES = 'searchStats';
const SIGNUPS = 'signupStats';
const WINDOWS_DAYS = [7, 30];
const DAY_MS = 86_400_000;
// The summary reads every row in the window. This keeps one admin page load bounded.
const MAX_ROWS = 50_000;
const SUMMARY_CACHE_MS = 60_000;
const DUPLICATE_WINDOW_MS = 20_000;

/** utm values come from a URL the visitor controls, so keep them short and plain. */
function cleanUtm(value) {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 _.+-]/g, '')
    .slice(0, 80)
    .trim();
  return cleaned || null;
}

function utmFromRequest(req) {
  return {
    utmSource: cleanUtm(req.get('x-utm-source')),
    utmCampaign: cleanUtm(req.get('x-utm-campaign')),
  };
}

function visitorKey(uid) {
  return crypto.createHash('sha256').update(`sitescope-visitor:${uid}`).digest('hex').slice(0, 24);
}

/** A slow first request that the browser retries should not count twice. */
const recent = new Map();

function isRecentDuplicate(key) {
  const now = Date.now();
  if (recent.size > 2000) {
    for (const [oldKey, at] of recent) {
      if (now - at > DUPLICATE_WINDOW_MS) recent.delete(oldKey);
    }
  }
  const seen = recent.get(key);
  recent.set(key, now);
  return seen != null && now - seen < DUPLICATE_WINDOW_MS;
}

/** Save one search. `dedupeKey` is held in memory only and never stored. */
async function recordSearch({ county, loggedIn, uid, utmSource, utmCampaign, dedupeKey }) {
  if (!firebaseConfigured()) return false;
  if (dedupeKey && isRecentDuplicate(dedupeKey)) return false;

  await firestore().collection(SEARCHES).add({
    ts: FieldValue.serverTimestamp(),
    county,
    userType: loggedIn ? 'logged_in' : 'anonymous',
    utmSource: utmSource || null,
    utmCampaign: utmCampaign || null,
    visitor: loggedIn ? null : visitorKey(uid),
  });
  return true;
}

const ALREADY_EXISTS = 6;

/** Save a new account once. Returns false if this account was already counted. */
async function recordSignup({ uid, utmSource, utmCampaign }) {
  if (!firebaseConfigured()) return false;
  try {
    await firestore().collection(SIGNUPS).doc(visitorKey(uid)).create({
      ts: FieldValue.serverTimestamp(),
      utmSource: utmSource || null,
      utmCampaign: utmCampaign || null,
    });
    return true;
  } catch (err) {
    if (err.code === ALREADY_EXISTS) return false;
    throw err;
  }
}

function countBy(rows, keyOf) {
  const counts = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || String(a.source).localeCompare(String(b.source)));
}

/**
 * Totals for one window. Rows are { ts (ms), userType, utmSource, visitor }.
 * A null source means the visitor arrived without a utm_source.
 */
function summarizeWindow(searches, signups, days, now) {
  const since = now - days * DAY_MS;
  const searchRows = searches.filter(row => row.ts >= since);
  const signupRows = signups.filter(row => row.ts >= since);
  const anonymous = searchRows.filter(row => row.userType === 'anonymous');

  return {
    days,
    totalSearches: searchRows.length,
    anonymousSearches: anonymous.length,
    loggedInSearches: searchRows.length - anonymous.length,
    uniqueAnonymousVisitors: new Set(anonymous.map(row => row.visitor).filter(Boolean)).size,
    searchesBySource: countBy(searchRows, row => row.utmSource || null),
    totalSignups: signupRows.length,
    signupsBySource: countBy(signupRows, row => row.utmSource || null),
  };
}

function summarize(searches, signups, now = Date.now()) {
  return WINDOWS_DAYS.map(days => summarizeWindow(searches, signups, days, now));
}

function toRows(snapshot) {
  return snapshot.docs.map(doc => {
    const data = doc.data();
    return { ...data, ts: data.ts?.toMillis?.() ?? 0 };
  });
}

let cached = null;

async function getSummary() {
  if (cached && Date.now() - cached.at < SUMMARY_CACHE_MS) return cached.value;

  const now = Date.now();
  const since = new Date(now - Math.max(...WINDOWS_DAYS) * DAY_MS);
  const db = firestore();
  const [searchSnap, signupSnap] = await Promise.all([
    db.collection(SEARCHES)
      .where('ts', '>=', since)
      .select('ts', 'userType', 'utmSource', 'visitor')
      .limit(MAX_ROWS + 1)
      .get(),
    db.collection(SIGNUPS)
      .where('ts', '>=', since)
      .select('ts', 'utmSource')
      .limit(MAX_ROWS + 1)
      .get(),
  ]);

  const value = {
    generatedAt: new Date(now).toISOString(),
    truncated: searchSnap.size > MAX_ROWS || signupSnap.size > MAX_ROWS,
    windows: summarize(toRows(searchSnap), toRows(signupSnap), now),
  };
  cached = { value, at: now };
  return value;
}

module.exports = {
  cleanUtm,
  utmFromRequest,
  visitorKey,
  recordSearch,
  recordSignup,
  summarize,
  getSummary,
};
