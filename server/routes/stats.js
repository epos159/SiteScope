const express = require('express');
const { firebaseConfigured, verifyRequest, isAnonymous } = require('../services/firebaseAdmin');
const { utmFromRequest, recordSignup, getSummary } = require('../services/searchStats');
const { requireAdmin } = require('../middleware/requireAdmin');

const router = express.Router();

// A sign-up report must come right after the login that created the account.
const FRESH_LOGIN_SECONDS = 15 * 60;

/**
 * The browser calls this once after it creates an account, sending the
 * first-visit utm values. Each account is counted once.
 */
router.post('/signup', async (req, res) => {
  if (!firebaseConfigured()) return res.status(204).end();

  let decoded;
  try {
    decoded = await verifyRequest(req);
  } catch {
    decoded = null;
  }
  if (!decoded || isAnonymous(decoded)) {
    return res.status(401).json({ error: 'Sign in to continue.' });
  }
  if (Date.now() / 1000 - (decoded.auth_time || 0) > FRESH_LOGIN_SECONDS) {
    return res.status(204).end();
  }

  try {
    await recordSignup({ uid: decoded.uid, ...utmFromRequest(req) });
    return res.status(204).end();
  } catch (err) {
    console.warn('[stats] could not save signup:', err.message);
    return res.status(204).end();
  }
});

/** Admin only: totals for the last 7 and 30 days. */
router.get('/summary', requireAdmin, async (_req, res) => {
  try {
    return res.json(await getSummary());
  } catch (err) {
    console.error('[stats] summary failed:', err.message);
    return res.status(502).json({ error: 'Could not load stats.' });
  }
});

module.exports = router;
