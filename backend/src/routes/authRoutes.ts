import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { readAuthConfig } from '../config/auth.js';
import { login, logout, me, register } from '../controllers/authController.js';
import { authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';

const limitMessage = { error: { message: 'Too many authentication attempts. Try again later.' } };

export function createAuthRoutes(config = readAuthConfig()) {
  const router = Router();
  router.use(authResponseHeaders);

  // Per-IP counters count all attempts and use the socket IP (trust proxy remains off).
  router.post('/register', rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false,
    message: limitMessage,
  }), register);
  router.post('/login', rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
    message: limitMessage,
  }), login(config));
  router.get('/me', requireAuthentication(config), me);
  router.post('/logout', requireAuthentication(config), logout);

  return router;
}
