const { firebaseConfigured, verifyRequest, isAnonymous } = require('../services/firebaseAdmin');

function adminEmails() {
  return new Set(
    String(process.env.ADMIN_EMAILS || '')
      .split(',')
      .map(email => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Admin-only routes. The caller must hold a real (not anonymous) login whose
 * email is verified and listed in ADMIN_EMAILS. With ADMIN_EMAILS unset nobody
 * gets in. A verified email is required so nobody can sign up with an admin
 * address they don't own.
 */
async function requireAdmin(req, res, next) {
  if (!firebaseConfigured()) {
    return res.status(503).json({ error: 'Sign-in checks are not available right now.' });
  }

  let decoded;
  try {
    decoded = await verifyRequest(req);
  } catch {
    decoded = null;
  }
  if (!decoded) return res.status(401).json({ error: 'Sign in to continue.', code: 'auth_required' });

  const email = String(decoded.email || '').toLowerCase();
  const allowed = !isAnonymous(decoded)
    && decoded.email_verified === true
    && adminEmails().has(email);
  if (!allowed) return res.status(403).json({ error: 'Not authorized.', code: 'not_admin' });

  req.admin = decoded;
  return next();
}

module.exports = { requireAdmin };
