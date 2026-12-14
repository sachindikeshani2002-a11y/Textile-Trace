import type { RequestHandler } from 'express';
import type { AuthConfig } from '../config/auth.js';
import { ACCESS_TOKEN_TTL_SECONDS } from '../config/auth.js';
import { authenticatedUser } from '../middleware/authenticate.js';
import { authenticateCredentials, currentProfile, invalidateAllSessions, registerUser } from '../services/authService.js';
import { signAccessToken } from '../services/tokenService.js';
import { validateLogin, validateRegistration } from '../validators/authValidator.js';

export const register: RequestHandler = async (req, res) => {
  const user = await registerUser(validateRegistration(req.body));
  res.status(201).json({ user });
};

export function login(config: AuthConfig): RequestHandler {
  return async (req, res) => {
    const input = validateLogin(req.body);
    const user = await authenticateCredentials(input.email, input.password);
    const profile = await currentProfile(user);
    const accessToken = signAccessToken(user._id.toString(), user.tokenVersion, config);
    res.json({ accessToken, tokenType: 'Bearer', expiresIn: ACCESS_TOKEN_TTL_SECONDS, user: profile });
  };
}

export const me: RequestHandler = async (req, res) => {
  res.json({ user: await currentProfile(authenticatedUser(req)) });
};

export const logout: RequestHandler = async (req, res) => {
  await invalidateAllSessions(authenticatedUser(req));
  res.json({ message: 'Logged out of all sessions.' });
};
