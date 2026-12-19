/**
 * Middleware to protect admin-only endpoints using x-admin-secret header.
 */
module.exports = function adminAuth(req, res, next) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) {
    return res.status(500).json({
      success: false,
      message: 'ADMIN_SECRET is not configured on the server.',
    });
  }

  const provided = req.headers['x-admin-secret'];
  if (!provided || provided !== secret) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized: Invalid admin secret.',
    });
  }

  next();
};
