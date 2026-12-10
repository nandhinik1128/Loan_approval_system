import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { findUserById } from '../services/store.js';

export async function authenticate(req, res, next) {
  try {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : null;

    if (!token) {
      return res.status(401).json({ message: 'Authentication token is required' });
    }

    // Pinning the algorithm blocks "alg: none" and algorithm-confusion attacks.
    const decoded = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    const user = await findUserById(decoded.sub);

    // tokenVersion is bumped on logout and password reset, which revokes every previously issued token.
    if (!user || (decoded.tv ?? 0) !== user.tokenVersion) {
      return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    }

    req.user = user;
    req.token = token;
    return next();
  } catch {
    // Never echo the verifier's error text back to the caller.
    return res.status(401).json({ message: 'Unauthorized' });
  }
}

export function authorizeRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied for this role' });
    }
    next();
  };
}
