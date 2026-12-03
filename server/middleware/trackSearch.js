const { COUNTIES, inferCountyKeyFromCoords } = require('../config/counties');
const { utmFromRequest, recordSearch } = require('../services/searchStats');

function countyFor(query) {
  const { countyKey, lat, lng } = query;
  const key = countyKey && COUNTIES[countyKey] ? countyKey : inferCountyKeyFromCoords(lat, lng);
  return key && COUNTIES[key] ? key : 'unsupported';
}

/**
 * Count a parcel search once the server has answered it.
 *
 * Only typed or selected address searches count — they send `address`. Clicking
 * a parcel on the map does not, and neither do refused or failed lookups. The
 * county and the logged-in/anonymous split come from the verified login, not
 * from anything the browser claims. Runs after requireResearch, which sets
 * req.access; with no login to check (local development) nothing is recorded.
 * Saving never delays or breaks the response.
 */
function trackSearch(req, res, next) {
  const decoded = req.access?.decoded;
  if (!req.query.address || !decoded) return next();

  const send = res.json.bind(res);
  res.json = body => {
    res.json = send;
    if (res.statusCode < 400 && !body?.error) {
      const { lat, lng, parcelId } = req.query;
      recordSearch({
        county: countyFor(req.query),
        loggedIn: !req.access.anonymous,
        uid: decoded.uid,
        ...utmFromRequest(req),
        dedupeKey: `${decoded.uid}|${lat}|${lng}|${parcelId || ''}`,
      }).catch(err => console.warn('[stats] could not save search:', err.message));
    }
    return send(body);
  };
  return next();
}

module.exports = { trackSearch };
