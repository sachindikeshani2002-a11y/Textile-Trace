# Textile Trace Backend

Backend foundation for Textile Trace, a role-based textile Digital Product Passport platform. Steps 1 and 2 provide an HTTP server, a public health check, and a MongoDB Atlas connection through Mongoose. Step 3 adds User, Organisation, and Membership data models. Step 4 adds secure user authentication. Step 5 adds role-based authorization, organisation isolation, and trusted administrator provisioning/account activation. Business APIs remain reserved for later steps.

## Technology stack

- Node.js 22 or newer and npm
- Express.js with TypeScript and ES modules
- CORS middleware and dotenv environment loading
- Mongoose for MongoDB Atlas connectivity
- bcryptjs for password hashing; jsonwebtoken for access tokens; express-rate-limit for authentication limits
- tsx for development reloads; TypeScript compiler for production builds
- Node.js test runner for HTTP, database configuration, and model checks

## Installation

Run all commands from the existing backend directory:

```sh
cd backend
npm install
```

On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

## Environment configuration

The server requires `MONGODB_URI` and `JWT_SECRET`. Keep your existing `.env` inside `backend/`; do not overwrite it. Only if `.env` does not exist, copy `.env.example` to `.env`, then replace the placeholders locally. This implementation does not change your actual `.env`; supply `JWT_SECRET` through your private runtime environment before starting:

```ini
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://127.0.0.1:5173
JWT_SECRET=<replace-with-64-random-hex-characters>
MONGODB_URI=mongodb+srv://<database-user>:<url-encoded-password>@<cluster-host>/textiletrace?retryWrites=true&w=majority
```

Existing process environment variables take precedence over `.env`. `PORT` must be an integer from 1 to 65535. `NODE_ENV` accepts `development`, `test`, or `production`. `FRONTEND_URL` must be an HTTP(S) origin without credentials, a path, query, or fragment. Invalid settings fail at startup.

`JWT_SECRET` must be 32 cryptographically random bytes encoded as exactly 64 hexadecimal characters. Missing, malformed, and obvious repeated values fail before the server connects or listens, in every environment. Generate a private value locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and put it in your secret manager or process environment; never share the output or commit it. There is no default signing secret or authentication bypass. Changing the key invalidates every previously issued token. The standalone MongoDB diagnostic does not require this authentication key.

Development and test environments allow both `http://127.0.0.1:5173` and `http://localhost:5173`, plus the configured `FRONTEND_URL`. Production allows only the configured origin. Requests without an Origin header, such as command-line health checks, are supported. CORS is browser access configuration; it does not replace authentication.

Real `.env` files, dependencies, build output, caches, and temporary files are ignored by `backend/.gitignore`. Never share or commit your real URI, credentials, or `.env` contents. Check the ignore rule without displaying file contents:

```sh
git check-ignore .env
```

## MongoDB Atlas setup

1. Open your existing Atlas project and cluster. In **Connect**, select **Drivers** and Node.js to obtain the connection string template.
2. Use the existing application database user and approved network access. The application user should have only the access needed for the application database. This step does not create an administrative user or change database roles, users, or Atlas permissions.
3. In your local `.env`, set `MONGODB_URI` to the connection string using that database user's credentials and the application database name (for example, `textiletrace`). Percent-encode special characters in the username or password. An Atlas account login is separate from a database user.
4. Confirm that the machine's outbound IP is already allowed by the project's IP access list. If existing access is insufficient, ask the project owner to resolve it through your normal access process. Do not grant broad network access to work around a connection error.
5. Keep `.env` in `backend/`. The loader resolves this file relative to the module, in both source and compiled code, even when launched from the repository root. The placeholder in `.env.example` is not a working connection string.

See the official [Atlas driver connection instructions](https://www.mongodb.com/docs/atlas/driver-connection/) and [connection troubleshooting guide](https://www.mongodb.com/docs/atlas/troubleshoot-connection/).

Startup validates that the URI is present and uses `mongodb://` or `mongodb+srv://`, then awaits `mongoose.connect()` before opening the HTTP listener. Server selection uses a 10-second timeout; DNS resolution can take longer. Successful startup prints `MongoDB connected.` followed by the HTTP listening message, without printing the URI or credentials. Initial connection failure prints a safe diagnostic, closes any database connection, and exits non-zero. Check the URI locally, database user credentials, cluster availability, DNS, and existing Atlas IP access when troubleshooting. Raw driver errors are intentionally not logged because they may include sensitive details.

SIGINT/SIGTERM closes the HTTP listener and database connection. A listener startup failure also closes the database connection. In Step 4, authentication imports the existing models, and startup awaits `User.init()` so the unique email index must be ready before accepting registration. Normal Mongoose model initialization can create collections and indexes when you run the server against your configured database; no server or Atlas connection is run as part of these changes or default tests. Startup fails closed if User initialization fails. The [Mongoose connection documentation](https://mongoosejs.com/docs/connections.html) describes connection promises and timeouts.

The application always selects `textiletrace` using the driver's `dbName` option, including when the URI omits the database or names a different one. Explicit `authSource` is preserved. Atlas SCRAM authentication defaults to `admin` when no authentication source is specified; this is separate from the application database.

Both Atlas URI formats are supported. SRV format discovers hosts and options through SRV/TXT records. Standard format must come directly from Atlas with its seed hostnames, ports, replica set, and authentication options. Do not replace SRV with guessed hostnames or literal IPs. Standard format still needs A/AAAA host lookups. TLS is required for both formats, and insecure certificate/hostname options are rejected.

### Connection diagnostic

From `backend/`, run this non-destructive diagnostic using your existing `.env`:

```sh
npm run db:diagnose
```

On Windows PowerShell, `npm.cmd run db:diagnose` avoids execution-policy issues. This command uses `tsx` directly and needs no prior build. It prints only stage results and seed numbers, suppressing the URI, credentials, hostnames, addresses, TXT values, and raw errors. It checks configuration, SRV/TXT when applicable, seed address resolution, TCP, and verified TLS. If any seed passes, it attempts a driver connection and a read-only `{ ping: 1 }` against `textiletrace`, then closes the connection. No models, collections, indexes, or documents are created. Ping confirms connectivity, not application read/write permissions. Any failed probe returns a non-zero exit status, even if a different seed permits ping. A 45-second limit bounds the diagnostic.

To use compiled JavaScript after `npm run build`, the equivalent command is `node dist/scripts/diagnoseMongo.js`. Server startup continues to await the Mongoose connection before accepting HTTP requests.

| Diagnostic | Meaning and next action |
| --- | --- |
| Configuration | Check the Atlas-provided URI and percent-encoding locally. The diagnostic never echoes invalid input. |
| DNS | Resolution failed before authentication. Use a trusted network with working DNS, or an approved resolver reachable from this network. Standard URIs avoid SRV/TXT only. |
| TCP | A seed port was refused, reset, or unreachable. Check outbound firewall/VPN policy, the Atlas-provided ports, cluster state, and Atlas Network Access. |
| TLS | TCP may be reachable while TLS fails. Check system time, trusted CAs, TLS inspection, and whether Atlas closes the handshake because of access restrictions. Keep certificate and hostname validation enabled. |
| Authentication | The server explicitly rejected authentication. Check the database user, encoded password, and `authSource`; the Atlas account login is separate. |
| Authorization | The authenticated user lacks the required database permission. Check access to `textiletrace` without granting broad roles. |
| Timeout | A timeout alone cannot distinguish an Atlas IP access list mismatch, blocked traffic, or an unavailable cluster. Check each directly. |

After changing networks, verify the current **public egress IP** in Atlas **Network Access** for the project containing `TextileTraceCluster`. Use a narrow approved entry, not broad internet access. A local Wi-Fi/hotspot address is not the public egress address. A mobile hotspot or another trusted, permitted network is a practical comparison when the current network restricts DNS or MongoDB traffic. Application code cannot lift those restrictions, and DNS overrides cannot repair blocked TCP or failed TLS.

### Optional DNS override

Leave `MONGODB_DNS_SERVERS` unset or empty to retain system DNS. If an administrator supplies a reachable, approved resolver, optionally set this variable to its IP address, or a comma-separated list of resolver IP addresses. You can set it in the process environment without changing `.env`. No resolver or network address is hardcoded. The override configures the driver's SRV/TXT resolver and a custom A/AAAA socket lookup; Node's `dns.setServers()` alone does not affect the OS `dns.lookup()` used by TCP sockets. SRV/TXT defaults change process-wide when an override is enabled. Remove the override and restart to return to system defaults. Do not force an unreachable public DNS server on a restricted network.

## Step 3: identity and organisation models

- `User` stores `fullName`, normalized unique `email`, `passwordHash`, `status`, `emailVerified`, and `platformRole`. Account status defaults to `pending`, email verification to `false`, and platform role to `user`. The separate `platform_admin` role does not create memberships or grant organisation roles automatically.
- `Organisation` stores `name`, `type` (`manufacturer`, `supplier`, `certifier`, or `retailer`), normalized `contactEmail`, `country`, `address`, and `status` (default `pending`). These contact and identity fields are required. Name and type/status indexes support lookups; organisation names and contact emails are intentionally not unique.
- `Membership` links `userId` and `organisationId` ObjectId references, with a per-organisation `role` and `status` (default `pending`). Roles are `manufacturer`, `supplier`, `certifier`, `retailer`, and `organization_admin`. A compound unique index on `{ userId, organisationId }` prevents duplicate pairs across all roles and statuses, including revoked memberships. Change or reactivate the existing membership instead of inserting a duplicate. An organisation/status index supports member listings.

Users can belong to several organisations with different roles. User and organisation statuses accept `active`, `pending`, and `suspended`; membership statuses accept `active`, `pending`, and `revoked`. All three schemas enable `createdAt`/`updatedAt` timestamps and export inferred TypeScript record types. Text fields have length limits and whitespace trimming. ObjectId paths validate identifier format; references do not themselves prove that the target document exists. Future write services must check referenced records and use `runValidators: true` for query updates.

The User schema accepts encoded bcrypt hashes (cost 10–31) or Argon2id hashes. Step 4 generates and verifies bcrypt hashes with cost 12. Existing synthetic or externally provisioned Argon2id records cannot authenticate through this bcrypt implementation; supporting those credentials requires an explicit migration or verifier. Ordinary Mongoose queries, including lean queries and populated User references, exclude `passwordHash` through `select: false`. Internal credential verification explicitly selects it. `toJSON()` and `toObject()` remove both the hash and the Step 4 `tokenVersion` session counter, including after explicit selection. Explicitly selected lean results and aggregation/raw collection access bypass document serialization; response code must never return those sensitive fields directly. Authentication responses use a separate explicit allowlist.

Unique constraints are database indexes, not Mongoose validators: indexes must exist before accepting writes, and duplicate key errors use MongoDB code `11000`. Step 4 now imports these models and awaits User initialization at startup. No model data or indexes are applied to Atlas while implementing this change or running default tests.

### Optional local model integration test

The default model tests use validation and mocked driver boundaries without a database or `.env`. To additionally verify real database uniqueness, projections, population, and timestamps, start a local disposable MongoDB instance yourself and set only this dedicated test variable:

```powershell
$env:TEXTILE_TRACE_TEST_MONGODB_URI = 'mongodb://127.0.0.1:27017'
npm test
Remove-Item Env:TEXTILE_TRACE_TEST_MONGODB_URI
```

These opt-in tests accept only loopback MongoDB URIs without credentials, options, or a database name. The model test creates a randomly named `textile_trace_test_*` database; the authentication test creates a separate `textile_trace_auth_test_*` database. Both use synthetic records, explicitly build indexes, and drop only their own database afterward. They never use `MONGODB_URI` or Atlas. Without the dedicated variable, both integration tests are reported as skipped. The authentication test verifies real registration, duplicate-email handling, pending-account rejection, test-only activation, login, membership and organisation changes, legacy session counter initialization, logout revocation, fresh login, and secret projections through HTTP.

## Step 4: secure authentication

All authentication routes are under `/api/v1/auth`. Requests and responses use JSON. Authentication responses, including parser errors, carry `Cache-Control: no-store`. Send access tokens only in `Authorization: Bearer <accessToken>` headers. Cookies, query parameters, URL roles, and frontend dropdown choices do not authenticate a user.

| Method and path | Request | Result |
| --- | --- | --- |
| `POST /api/v1/auth/register` | Exactly `fullName`, `email`, `password` strings | 201 with `{ user }`; no token and no memberships |
| `POST /api/v1/auth/login` | Exactly `email`, `password` strings | 200 with `{ accessToken, tokenType: "Bearer", expiresIn: 900, user }` for an active user |
| `GET /api/v1/auth/me` | Bearer token | 200 with `{ user }`, including current platform role and active memberships |
| `POST /api/v1/auth/logout` | Bearer token | 200 with `{ message: "Logged out of all sessions." }` after a successful database version increment |

Example registration body (synthetic data only):

```json
{
  "fullName": "Example Person",
  "email": "person@example.invalid",
  "password": "Example long passphrase 42!"
}
```

Registration trims and normalizes name whitespace, trims/lowercases email, validates field types and lengths, and rejects extra fields. Passwords require at least 12 Unicode characters and at most 72 UTF-8 bytes, with no null characters. Passwords are never trimmed or normalized; bcrypt inputs over 72 bytes are rejected rather than truncated. Unique salts and bcrypt cost 12 protect stored passwords. Duplicate emails, including races resolved by MongoDB's unique index, return a fixed 409 error without raw driver details. Validation errors return 400.

New users retain the existing safe defaults: `platformRole: "user"`, `status: "pending"`, `emailVerified: false`, and `tokenVersion: 0`. They cannot log in until activated by a trusted provisioning process. No organisation or membership is created. All extra fields are rejected, including `platformRole`, `role`, `organisationRole`, `membership`, `isAdmin`, `accountStatus`, `status`, `emailVerified`, and `passwordHash`.

Login returns the same 401 `Invalid email or password.` response for an unknown email, wrong password, or a non-active account. An unknown email still triggers bcrypt comparison against a hash of a discarded random value. Malformed inputs return 400 independently of account existence. Login never changes roles. Ten login attempts per socket IP per 15 minutes are allowed; registration has a separate five-attempt limit. All attempts count, including validation failures and successful logins. Excess requests return 429 with `Retry-After` and standard rate-limit headers. The existing Express proxy trust remains off, so caller-supplied forwarded IP headers do not bypass limits.

Tokens use HS256, a 15-minute expiry, issuer `textile-trace-backend`, audience `textile-trace-api`, a unique token ID, the user's database ID as `sub`, and the server session version. They contain no roles, memberships, email, passwords, or hashes. Verification requires the expected signature, algorithm, issuer, audience, expiry, issue time, lifetime, subject format, and a nonnegative integer version. Authentication then loads the current User from MongoDB and rejects deleted/non-active users or mismatched versions with 401. A valid signature alone never grants access. Roles present in incoming token claims, URL parameters, headers, or bodies are not authoritative.

Safe profiles contain `id`, `fullName`, `email`, `status`, `emailVerified`, `platformRole`, `createdAt`, `updatedAt`, and `memberships`. Each returned membership has `id`, `organisationId`, `organisationName`, `organisationType`, `role`, and `status`. Login and `/me` query memberships from MongoDB each time, returning only this user's active memberships in existing active organisations. Pending/revoked memberships and missing/pending/suspended organisations are excluded. Organisation contact/address fields, hashes, and session versions are never serialized into these profiles.

Logout atomically increments the authenticated user's `tokenVersion` in MongoDB. **This invalidates all previously issued sessions for that user**, including tokens from other devices, on subsequent authenticated requests. A fresh login uses the new version. Logout returns success only after a confirmed database modification; a failed/racing update does not claim revocation. Legacy User documents with no stored counter hydrate with zero, and logout initializes their stored counter to one. Already executing requests are not cancelled. There are no refresh tokens in Step 4; log in again after expiry.

The demo frontend Manufacturer/Supplier/Reviewer/Retailer/Administrator dropdown confers no authority. Public registration and login cannot provision `platform_admin`, activate an account, or assign memberships. Step 5 derives permissions from current User and Membership records; use the trusted provisioning and activation workflow below. No real account is created or activated by implementing or testing this step. Frontend role switching remains outside this backend change.

Before production deployment, supply a private JWT key and restrict the trusted operator environment. Serve authentication over HTTPS. The current rate limiter uses per-process memory: counters reset on restart and are independent across instances. Use a shared store for multiple instances, and configure proxy trust for your known deployment topology before relying on client IPs behind a reverse proxy. No TLS/certificate validation is weakened by this implementation. Unexpected errors log only a fixed diagnostic, so raw persistence/validation errors cannot leak secrets; integrate structured, redacted operational diagnostics separately if needed.

Library references: [bcryptjs password limits](https://www.npmjs.com/package/bcryptjs), [jsonwebtoken signing and verification](https://github.com/auth0/node-jsonwebtoken), and [express-rate-limit configuration](https://github.com/express-rate-limit/express-rate-limit/blob/main/docs/reference/configuration.mdx).

## Step 5: roles and permissions

Platform authority uses `User.platformRole` (`user` or `platform_admin`). Organisation authority uses the existing `Membership.role` values: `organization_admin` (the schema's exact spelling), `manufacturer`, `supplier`, `certifier`, and `retailer`. A membership grants authority only for its own `organisationId`. A person may hold different roles in several organisations. Organisation type alone grants no permission.

The central, immutable policy in `src/policies/permissions.ts` uses explicit actions:

| Role | Granted action | Scope |
| --- | --- | --- |
| `user` | None at platform level | Organisation grants depend on memberships |
| `platform_admin` | `platform.users.activate`, `platform.organisations.manage` | Explicit platform endpoints only |
| `organization_admin` | `organisation.memberships.manage` | Own active organisation; restrictions below |
| `manufacturer` | `manufacturing.manage` | Resources owned by the active membership's organisation |
| `supplier` | `supply.manage` | Resources owned by the active membership's organisation |
| `certifier` | `certification.manage` | Certification resources owned by the active membership's organisation |
| `retailer` | `retail.manage` | Resources owned by the active membership's organisation |

Every unlisted role/action combination is denied, including unknown actions and wildcard strings. Organisation administrators have no implicit manufacturing, supply, certification, retail, or platform permissions. Platform administrators have no implicit organisation permissions. `platform.organisations.manage` reserves an explicit platform administration policy; no organisation administration API is implemented yet. Business actions are reusable policies only; no Product, Supplier, Supply Chain, Evidence, Certificate, Passport, or Dashboard API is introduced.

### Organisation isolation and middleware composition

Mount `requireAuthentication(config)` before `requirePlatformPermission(action)` or `...requireOrganisationPermission(action)`. Authentication verifies the existing JWT signature, issuer, audience, expiry, subject, and session version, and reloads the active user from MongoDB. JWT role/organisation claims, body fields, query values, headers, and frontend role choices grant no authority. Changing a signed token fails verification; extra claims in an otherwise valid signed token are ignored for authorization.

`requireOrganisationMembership()` validates the `:organisationId` route parameter as exactly 24 hex characters, loads the active organisation, and loads an active membership for the authenticated user in that organisation. `requireOrganisationPermission(action)` includes those checks and then evaluates the database membership role. Pending/revoked memberships, missing memberships, and pending/suspended/missing organisations return the same generic 403. Pending/suspended/deleted users and invalidated sessions return 401 through authentication. Missing/malformed target IDs return 400 after authentication. Authenticated users without the requested permission receive 403. Responses expose no underlying roles, tenant existence, or database diagnostics.

The resolved scope is stored in a private request WeakMap. Future handlers must apply `organisationFilter(req)` to **every** private read, update, delete, and list query, together with separately validated resource IDs. For example, `Resource.findOne({ _id: validatedResourceId, ...organisationFilter(req) })`. Construct filters from allowlisted inputs and never let client filters overwrite this scope. A route ID selects a target; it is never proof of access. Loading a resource by ID alone after checking a membership would still permit cross-organisation access and is prohibited. This must be integrated and tested when each future module is built.

Certifiers currently receive no access to resources owned by another organisation. Any future certification work across organisations must add an explicit owner-approved assignment/grant check and resource-level policy; a certifier role alone must never authorize it. No organisation membership bypass exists in the shared middleware. The sole implemented endpoint that deliberately needs no organisation membership is the platform-only account activation endpoint below.

### Narrow administrative endpoints

All endpoints require a Bearer token and return uncacheable responses using the existing error envelope.

| Endpoint | Permission and behavior |
| --- | --- |
| `POST /api/v1/admin/users/:userId/activate` | `platform.users.activate`; activate an existing pending ordinary account, increment its session version, preserve its platform role and `emailVerified`; no request fields accepted (empty object permitted) |
| `PATCH /api/v1/organisations/:organisationId/memberships/:membershipId` | `organisation.memberships.manage`; update an existing ordinary membership's `role` and/or `status` in the authorized organisation |

Activation denies missing, already active, suspended, or platform-admin targets with generic 403; it never unsuspends an account, grants a role, or verifies email. A conditional update prevents overwriting a concurrent suspension or privilege change. Existing sessions are invalidated; the activated person must log in again. Repeating activation returns 403 because the account is no longer pending.

Membership updates accept only model-defined role/status values and reject all extra fields. Organisation administrators cannot change their own membership, grant `organization_admin`, or change any existing organisation administrator (including a pending/revoked one). They cannot change a membership's owner/organisation, alter a User's global status/platform role, or activate a pending User. Conditional writes include the organisation and target's original state to prevent overwriting a concurrent promotion or move. Repeating an unchanged ordinary membership update succeeds. There is no membership creation/invitation API or organisation-admin grant API in this step. Initial organisation activation, membership creation, and organisation-admin assignment remain trusted operator responsibilities pending a dedicated audited workflow.

### Trusted first-administrator setup

The standalone local command **updates an existing account only**. It never creates an account, accepts a password, runs at startup, or exposes public provisioning. The first administrator requires no prior administrator: authority comes from a trusted operator with local process access and the secured database credentials. This same trusted command can provision an additional explicitly selected administrator; it is idempotent, rather than restricted to the first account.

1. The intended person registers through the existing public registration endpoint with their own private password. The account remains `pending` and `user`.
2. A trusted operator independently verifies the person's identity and their exact account ID. Do not promote an account based solely on an unverified request or submitted email. Keep the operator workstation, database credentials, and process environment restricted.
3. From `backend/`, with the existing secure MongoDB configuration available, explicitly opt in for this command in PowerShell:

   ```powershell
   $env:TEXTILE_TRACE_ALLOW_ADMIN_PROVISIONING = 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS'
   try {
     npm.cmd run admin:provision -- --user-id <verified-existing-user-id>
   } finally {
     Remove-Item Env:TEXTILE_TRACE_ALLOW_ADMIN_PROVISIONING -ErrorAction SilentlyContinue
   }
   ```

   Replace the account ID placeholder before running. The opt-in must be in the process environment: the command validates it and its strict arguments before loading `.env` or database modules. Do not persist the opt-in in `.env`. The command reuses the existing MongoDB configuration and TLS validation, disables automatic collection/index creation, and disconnects on success or failure. It prints fixed result messages without credentials or identity data and exits non-zero on failure. The compiled alternative after building is `node dist/scripts/provisionAdmin.js --user-id <verified-existing-user-id>` with the same opt-in.
4. The command accepts only an existing pending/active ordinary user, sets `status=active` and `platformRole=platform_admin`, and increments `tokenVersion` atomically. Suspended/missing users and concurrent state changes are rejected. An already active platform administrator produces a no-op. Email verification and memberships are unchanged. The administrator logs in through the existing login endpoint.
5. For subsequent ordinary-user activation, that active platform administrator calls `POST /api/v1/admin/users/<pending-user-id>/activate` with their Bearer token. Ordinary users and organisation administrators cannot call this successfully. No HTTP endpoint grants platform administrator status.

This command was **not run against the configured database** while implementing Step 5. No real account or Atlas configuration was modified. No bootstrap credentials are embedded in source or added to the real `.env`.

### Security limits and future integration

Authorization uses a fresh database read on every request; role/status changes and logout take effect on subsequent requests. Already authorized in-flight work is not cancelled. Reads of actor, organisation, and membership are not a multi-document transaction: future high-impact writes requiring atomic revocation must use transactional rechecks or equivalent concurrency controls. Conditional target writes here prevent stale target overwrites. There is no RBAC cache or frontend authority override.

Production audit persistence, operator approval records, account identity/email verification, organisation onboarding, invitation flows, organisation-admin assignment/recovery, suspension APIs, and platform organisation management remain future work. Record trusted provisioning/activation decisions through your operational process until durable auditing is integrated. Do not expose internal provisioning services as HTTP handlers. Business modules must compose authentication, the explicit action policy, resource ownership filters, and any assignment checks; this middleware does not automatically secure routes that omit it. No business/domain API or frontend change is included.

## Run the server

Development with automatic reload:

```sh
npm run dev
```

Type checking and production build:

```sh
npm run typecheck
npm run build
npm start
```

To run in production mode, set `NODE_ENV=production` and `FRONTEND_URL` to the frontend origin before starting. `npm start` requires an existing build in `dist/`. The default backend address is `http://127.0.0.1:5000`.

## Initial API contract

`GET /api/v1/health` remains public and its response is unchanged. Production server startup requires a successful database connection first. The endpoint itself is a liveness check; it does not query MongoDB or report ongoing database readiness. A successful request returns HTTP 200 with JSON:

```json
{
  "status": "ok",
  "service": "Textile Trace Backend"
}
```

Try it in a browser or run:

```sh
curl http://127.0.0.1:5000/api/v1/health
```

In Windows PowerShell, use `curl.exe` or `Invoke-RestMethod http://127.0.0.1:5000/api/v1/health`.

Unknown routes return HTTP 404, for example:

```json
{
  "error": {
    "message": "Route not found: GET /api/v1/missing"
  }
}
```

Centralized middleware returns the same JSON error envelope for malformed JSON (400), disallowed origins (403), oversized JSON bodies (413), unsupported encodings (415), and unexpected server errors (500). JSON bodies are limited to 1 MB. Unexpected errors do not expose internal details to clients.

## Structure

```text
src/
  config/env.ts                 Environment loading and validation
  config/auth.ts                Required signing key and fixed token settings
  config/db.ts                  Reusable MongoDB connection and safe errors
  config/mongoConfig.ts         URI validation, database/TLS options, optional DNS
  config/mongoErrors.ts         Safe nested driver error classification
  controllers/healthController.ts
  controllers/authController.ts Registration, login, current user, logout
  middleware/authenticate.ts    Token and database session checks; safe cache headers
  middleware/authorize.ts       Platform actions, current memberships, trusted tenant filters
  middleware/errorHandler.ts
  middleware/notFound.ts
  models/User.ts                User identity and separate platform role
  models/Organisation.ts        Organisation details and type
  models/Membership.ts          Per-organisation user roles and unique membership pair
  routes/healthRoutes.ts
  routes/authRoutes.ts          Authentication endpoints and rate limits
  routes/administrationRoutes.ts Platform activation and restricted membership updates
  policies/permissions.ts       Explicit deny-by-default platform/organisation action matrix
  services/authService.ts       Hashing, safe profiles, MongoDB session invalidation
  services/authError.ts         Fixed authentication error responses
  services/tokenService.ts      JWT signing and strict verification
  services/administrationService.ts Conditional account activation and membership updates
  services/adminProvisioningService.ts Trusted operator promotion; never exposed over HTTP
  validators/authValidator.ts   Strict public input allowlists and validation
  app.ts                        Express app without opening a port
  server.ts                     HTTP listener and shutdown handling
  scripts/diagnoseMongo.ts       Read-only DNS/TCP/TLS and database ping checks
  scripts/provisionAdmin.ts      Explicit, idempotent local operator command; never startup
tests/health.test.mjs            HTTP integration checks
tests/auth.test.mjs              Authentication, privilege injection, JWT/session checks
tests/auth.integration.test.mjs  Optional HTTP checks against an isolated local MongoDB
tests/helpers/authHarness.mjs    Isolated HTTP harness with mocked driver boundaries
tests/rbac.test.mjs              Role matrix, tenant isolation, escalation, activation/provisioning
tests/db.test.mjs                Database configuration and startup checks
tests/mongo-diagnostics.test.mjs Diagnostics, redaction, DNS overrides, and TLS checks
tests/models.test.mjs            Offline schema validation, projections, and serialization
tests/models.integration.test.mjs Optional isolated local MongoDB integration checks
```

Local TypeScript imports use `.js` extensions so compiled output runs directly as Node.js ES modules. Placeholder folders contain only `.gitkeep` files.

## Verification

```sh
npm run typecheck
npm run build
npm test
```

`npm test` builds the backend and tests health responses, both frontend origins and their preflight requests, rejected origins, unknown routes, malformed JSON, and body size limits using a temporary local HTTP port. Database checks cover missing/blank/unsupported URIs, awaited connections, timeout configuration, safe errors, cleanup, and subprocess startup failures with non-zero exits. A mocked startup check verifies connection-before-listen ordering and cleanup on an occupied port. Model tests cover required fields, enums, email normalization, field limits, malformed ObjectIds, encoded hash validation, password exclusion in actual Mongoose query projections, document serialization, index declarations, and independent organisation/platform roles. Automated tests use synthetic settings and mocked connections; they do not contact Atlas or use local database credentials. The optional local integration test described above verifies database index enforcement when explicitly enabled.

Authentication tests run real HTTP routes, bcrypt, JWT signing/verification, and Mongoose queries with mocked driver boundaries and forbidden database connections. They cover registration validation and salts, duplicate errors, privilege/prototype injection, generic credential failures, inactive accounts, strict token claims and tampering, current memberships, safe serialization and logs, legacy session counters, all-session logout invalidation, failed logout updates, rate limits, missing/weak signing keys, and uncacheable parser errors. Startup checks also verify that the unique user index is ready before listening and that an index failure closes the database. Enable the two local integration tests above to additionally verify actual MongoDB behavior; no default test uses Atlas.

RBAC tests use the same isolated driver mocks with database connections forbidden. Real HTTP, JWT verification, Mongoose casting, and middleware exercise every role/action combination, multi-organisation memberships, private resource filtering, pending/revoked memberships, inactive organisations/users, role changes, logout, modified/signed extra JWT claims, strict IDs, self-promotion, target races, restricted membership changes, trusted activation, idempotent provisioning, and the command's process opt-in gate. Test-only resource routes are not part of the application. Provisioning tests update synthetic in-memory records only and never invoke real account provisioning.

To verify the real connection separately, run `npm run db:diagnose`. Success includes `PASS MongoDB connection and read-only ping: textiletrace.` For the application startup check, run `npm start` after building, confirm `MongoDB connected.` appears before the listening message, then request `/api/v1/health` using the command above. Stop with Ctrl+C. No credentials need to be printed or supplied as command-line arguments.

## Development phases

1. Initial setup: server, configuration, health endpoint, build scripts, and checks (complete).
2. MongoDB Atlas connection and configuration (implemented).
3. User, Organisation, and Membership models, validation, and tests (implemented).
4. Secure registration, login, current user, and logout (implemented).
5. Role-based authorization, organisation isolation, restricted membership updates, and trusted provisioning/activation (implemented).
6. Later approved steps: products and supplier evidence; certification review and traceability; versioned public passports, dashboards, and audit logging. Define those API contracts against the existing frontend structures when each step is approved.

Step 5 adds authorization and narrow administrative workflows only. Business modules and frontend changes remain outside this step.
