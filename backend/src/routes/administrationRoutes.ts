import { Router } from 'express';
import { readAuthConfig } from '../config/auth.js';
import { authenticatedUser, authResponseHeaders, requireAuthentication } from '../middleware/authenticate.js';
import { organisationScope, requireOrganisationPermission, requirePlatformPermission } from '../middleware/authorize.js';
import { activatePendingUser, changeOrdinaryMembership } from '../services/administrationService.js';
import { AuthError } from '../services/authError.js';

export function createAdministrationRoutes(config = readAuthConfig()) {
  const router = Router();
  router.use(['/admin', '/organisations'], authResponseHeaders, requireAuthentication(config));
  // Platform-only policy: deliberately operates without an organisation membership.
  router.post('/admin/users/:userId/activate', requirePlatformPermission('platform.users.activate'), async (req, res) => {
    if (req.body !== undefined && (typeof req.body !== 'object' || req.body === null ||
        Array.isArray(req.body) || Object.keys(req.body).length)) {
      throw new AuthError(400, 'Do not provide activation fields.');
    }
    await activatePendingUser(req.params.userId);
    res.json({ message: 'Account activated.' });
  });
  router.patch('/organisations/:organisationId/memberships/:membershipId',
    ...requireOrganisationPermission('organisation.memberships.manage'), async (req, res) => {
      await changeOrdinaryMembership(authenticatedUser(req)._id.toString(),
        organisationScope(req).organisationId, req.params.membershipId, req.body);
      res.json({ message: 'Membership updated.' });
    });
  return router;
}
