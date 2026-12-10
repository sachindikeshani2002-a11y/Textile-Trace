# Textile Trace Backend

Backend foundation for Textile Trace, a role-based textile Digital Product Passport platform. Steps 1 and 2 provide an HTTP server, a public health check, and a MongoDB Atlas connection through Mongoose. Step 3 adds User, Organisation, and Membership data models. Step 4 adds secure user authentication. Step 5 adds role-based authorization, organisation isolation, and trusted administrator provisioning/account activation. Step 6 adds private textile product management for manufacturer organisations. Step 7 adds a restricted supplier directory, supplier-approved relationships, supplier profile editing, and declared product material sourcing.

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
npm ci
```

On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

## Environment configuration

The server requires `MONGODB_URI` and `JWT_SECRET`. Keep your existing `.env` inside `backend/`; do not overwrite it. Only if `.env` does not exist, copy `.env.example` to `.env`, then replace the placeholders locally. This implementation does not change your actual `.env`; supply `JWT_SECRET` through your private runtime environment before starting:

```ini
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://127.0.0.1:5173
PUBLIC_PASSPORT_FRONTEND_URL=https://passport.example.invalid
MONGODB_DNS_SERVERS=
JWT_SECRET=<replace-with-64-random-hex-characters>
MONGODB_URI=mongodb+srv://<database-user>:<url-encoded-password>@<cluster-host>/textiletrace?retryWrites=true&w=majority
```

Existing process environment variables take precedence over `.env`. `PORT` must be an integer from 1 to 65535. `NODE_ENV` accepts `development`, `test`, or `production`. `FRONTEND_URL` must be HTTPS in production and may be HTTP(S) in development or test. It must be an origin without credentials, a path, query, or fragment. Invalid settings fail at startup.

`JWT_SECRET` must be 32 cryptographically random bytes encoded as exactly 64 hexadecimal characters. Missing, malformed, and obvious repeated values fail before the server connects or listens, in every environment. Generate a private value locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and put it in your secret manager or process environment; never share the output or commit it. There is no default signing secret or authentication bypass. Changing the key invalidates every previously issued token. The standalone MongoDB diagnostic does not require this authentication key.

Development and test environments allow both `http://127.0.0.1:5173` and `http://localhost:5173`, plus the configured `FRONTEND_URL`. Production allows the configured HTTPS application origin. The separate passport frontend origin also has CORS access to the public passport routes. Requests without an Origin header, such as command-line health checks, are supported. CORS is browser access configuration; it does not replace authentication.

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

SIGINT/SIGTERM closes the HTTP listener and database connection. A listener startup failure also closes the database connection. Startup awaits index initialization for users, products, supplier relationships, material sourcing, passports, memberships, and certifier assignments before opening the listener. Normal Mongoose model initialization can create collections and indexes when you run the server against your configured database; no server or Atlas connection is run as part of these changes or default tests. Startup fails closed if any initialization fails. Existing duplicates or insufficient index privileges must be resolved through the normal database maintenance process. The [Mongoose connection documentation](https://mongoosejs.com/docs/connections.html) describes connection promises and timeouts.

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

See [isolated MongoDB integration tests](#isolated-mongodb-integration-tests) for setup and the explicit write opt-in.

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
| `organization_admin` | `supplier.profile.update` | Own active supplier organisation; `name` and `country` only (Step 7) |
| `manufacturer` | `manufacturing.manage` | Resources owned by the active membership's organisation |
| `supplier` | `supply.manage` | Resources owned by the active membership's organisation |
| `certifier` | `certification.manage` | Certification resources owned by the active membership's organisation |
| `retailer` | `retail.manage` | Resources owned by the active membership's organisation |

Every unlisted role/action combination is denied, including unknown actions and wildcard strings. Organisation administrators have no implicit manufacturing, supply, certification, retail, or platform permissions. Platform administrators have no implicit organisation permissions. `platform.organisations.manage` reserves an explicit platform administration policy. Step 6 uses `manufacturing.manage` for private product management. Step 7 reuses `manufacturing.manage` and `supply.manage` for supplier relationships and adds only the explicit `supplier.profile.update` organisation administrator grant. Supply Chain, Evidence, Certificate, Passport, and Dashboard APIs remain future work.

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

Production audit persistence, operator approval records, account identity/email verification, organisation onboarding, invitation flows, organisation-admin assignment/recovery, suspension APIs, and platform organisation management remain future work. Record trusted provisioning/activation decisions through your operational process until durable auditing is integrated. Do not expose internal provisioning services as HTTP handlers. Business modules must compose authentication, the explicit action policy, resource ownership filters, and any assignment checks; this middleware does not automatically secure routes that omit it. Product integration is described below. Frontend changes remain outside this backend work.

## Step 6: textile product management

Products are private records owned by one active **manufacturer** organisation. All four endpoints require a current active User, a current active membership with `manufacturing.manage` (currently only the `manufacturer` membership role), and an active Organisation whose stored `type` is `manufacturer`. The existing permission matrix is unchanged: organisation administrators, suppliers, certifiers, and retailers receive no implicit product access. A platform administrator needs the same manufacturer membership as any other user; no product bypass is provided.

### Product schema and validation

| Field | Rules |
| --- | --- |
| `name` | Required trimmed text, 1–160 characters, no control characters |
| `sku` | Required, trimmed and normalized to uppercase, 1–64 ASCII characters; first character a letter/digit, remaining characters letters/digits, `.`, `_`, or `-` |
| `description` | Optional trimmed text, maximum 4,000 characters, default empty string; line breaks/tabs permitted, other control characters rejected |
| `manufacturerOrganisationId` | Immutable Organisation ObjectId derived from the trusted request scope |
| `category` | Required: `apparel`, `fabric`, `yarn`, `home_textile`, `technical_textile`, `accessory`, or `other` |
| `materials` | Required array of 1–20 distinct `{ "name": string, "percentage": number }` entries; material names 1–80 characters, case-insensitive duplicate detection; no nested extra fields |
| `countryOfManufacture` | Required trimmed country name, 2–100 characters; Unicode letters, spaces, periods, apostrophes, parentheses and hyphens; follows the existing Organisation country-name convention |
| `imageUrls` | Optional array of up to five distinct HTTPS URLs, each at most 2,048 characters; default empty array |
| `status` | Server initializes `draft`; PATCH follows the lifecycle below |
| `createdBy`, `updatedBy` | User ObjectIds derived from the authenticated database user; creator is immutable |
| `createdAt`, `updatedAt` | Server-managed Mongoose timestamps |

Each material percentage must be a finite numeric value greater than zero and at most 100; numeric strings are rejected by the API. Composition must total **100% ±0.1 percentage points**, with an extra `1e-9` floating-point epsilon. For example, three values of `33.3` are accepted. Totals outside this tolerance and duplicate material names are rejected on both creation and replacement. PATCH replaces the whole materials array and validates the full resulting document.

Image URLs must have a syntactically valid domain name and use HTTPS's default port. Userinfo credentials, fragments, whitespace, backslashes, IP literals, `localhost`, `.local`, `.internal`, alternate ports, and non-HTTPS schemes are rejected. The backend stores references only: it never downloads URLs, uploads files, checks image contents, or verifies remote availability. Remote images and country names are not certified facts; content verification and a canonical country registry are future integration work.

SKU uniqueness is enforced by a compound unique index on `{ manufacturerOrganisationId, sku }`. Different manufacturers may use the same SKU. Archived products retain their SKU reservation. Additional indexes prefix the manufacturer owner for status/category/date listing and name sorting. Index readiness is required before server startup completes. No indexes or records were applied to Atlas while implementing or running default tests.

Request bodies use strict allowlists. Creation requires `name`, `sku`, `category`, `materials`, and `countryOfManufacture`; `description` and `imageUrls` are optional. PATCH accepts these content fields and controlled `status` updates, with at least one field required. Creation rejects **all** caller-supplied statuses. Both reject ownership/audit fields, IDs, timestamps, internal versions, roles/permissions, unknown fields, dotted updates, and MongoDB operators. IDs must be exactly 24 hexadecimal characters. Responses use explicit DTOs and never expose `__v`, raw persistence errors, or arbitrary stored fields.

### Product endpoints

All paths start with `/api/v1/organisations/:organisationId/products` and require `Authorization: Bearer <access-token>`.

| Method and suffix | Result |
| --- | --- |
| `POST /` | Create a draft; 201 with `{ "product": ... }` and a Location header |
| `GET /` | List the authorised manufacturer's products; 200 with `{ "products": [...], "pagination": { "page", "limit", "total", "totalPages" } }` |
| `GET /:productId` | Retrieve an owned product, including an archived product; 200 with `{ "product": ... }` |
| `PATCH /:productId` | Edit allowed fields or change status; 200 with `{ "product": ... }` |

There is no DELETE endpoint. Validation returns 400; missing/invalid authentication or inactive accounts return 401; denied membership/permission/organisation checks return 403. An unknown product and another manufacturer's product return the same generic 404 after organisation authorization. Duplicate SKUs, invalid lifecycle edits, and concurrent update conflicts return 409. All use the existing `{ "error": { "message": "..." } }` envelope and uncacheable headers.

List query parameters are scalar strings from this allowlist only:

| Parameter | Rules/default |
| --- | --- |
| `page` | Positive integer, 1–10,000; default 1 |
| `limit` | Positive integer, 1–100; default 20 |
| `search` | Trimmed text, 1–100 characters; case-insensitive literal substring in name or SKU; regex metacharacters are escaped |
| `sku` | Exact match after the same uppercase normalization as creation |
| `category` | One of the product categories |
| `status` | `draft`, `ready_for_review`, `archived`, or `all`; default includes drafts and ready-for-review products only |
| `sort` | `newest` (default), `oldest`, `name`, or `sku`; stable `_id` tie-breaker |

Repeated parameters, nested/operator parameters, arbitrary filters/sorts, zero/negative/fractional pagination, and excessive bounds are rejected. Empty result sets have `totalPages: 0`; pages beyond the result range return an empty array. Counts and paginated records are separate queries rather than a snapshot transaction, so totals can change during concurrent activity. Literal substring searching stays tenant-scoped but may scan that manufacturer's records; dedicated search/cursor pagination can be added if volumes require it.

### Product lifecycle and concurrency

Allowed state changes are `draft → ready_for_review`, `draft → archived`, `ready_for_review → draft`, and `ready_for_review → archived`. Repeating the current non-archived status is permitted. Archived products are terminal and read-only, including repeated archive requests; they can still be retrieved or explicitly listed.

Content can be edited in draft. A ready-for-review product must return to draft before content edits; PATCH can combine `status: "draft"` with those edits. Submission to review has no certification, approval, publication, public passport, or QR behavior.

Every product lookup and write filters on both the product ID and the trusted `manufacturerOrganisationId`. Listing and counts carry the same tenant filter. Updates validate a complete resulting record, then atomically match the owner, original status, and internal version and increment that version. A racing modification returns 409 instead of silently overwriting the winning update; reload before retrying. The API does not provide a client revision/ETag precondition, so this protects simultaneous server-side updates rather than rejecting all sequential edits based on an old UI snapshot.

The existing authorization limits still apply: in-flight work is not cancelled by a concurrent membership/account/organisation revocation. Transactional actor revocation, durable product audit history, uploads/image scanning, evidence, certification, supply-chain events, public passports, and QR publication remain later work. No frontend or real database records are changed by this implementation.

### Dummy request and response examples

All IDs, names, and domains below are synthetic; the caller must use an organisation they actually belong to in their own environment. The example request needs a manufacturer membership and the existing login token; no credentials are embedded here.

```http
POST /api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/products
Authorization: Bearer <access-token>
Content-Type: application/json

{
  "name": "Organic Cotton T-Shirt",
  "sku": "shirt-001",
  "description": "Example garment for development documentation.",
  "category": "apparel",
  "materials": [
    { "name": "Cotton", "percentage": 95 },
    { "name": "Elastane", "percentage": 5 }
  ],
  "countryOfManufacture": "Sri Lanka",
  "imageUrls": ["https://images.example.invalid/shirt.jpg"]
}
```

Example 201 response (Location points to the product URL):

```json
{
  "product": {
    "id": "cccccccccccccccccccccccc",
    "name": "Organic Cotton T-Shirt",
    "sku": "SHIRT-001",
    "description": "Example garment for development documentation.",
    "manufacturerOrganisationId": "aaaaaaaaaaaaaaaaaaaaaaaa",
    "category": "apparel",
    "materials": [{ "name": "Cotton", "percentage": 95 }, { "name": "Elastane", "percentage": 5 }],
    "countryOfManufacture": "Sri Lanka",
    "imageUrls": ["https://images.example.invalid/shirt.jpg"],
    "status": "draft",
    "createdBy": "bbbbbbbbbbbbbbbbbbbbbbbb",
    "updatedBy": "bbbbbbbbbbbbbbbbbbbbbbbb",
    "createdAt": "2026-12-09T00:00:00.000Z",
    "updatedAt": "2026-12-09T00:00:00.000Z"
  }
}
```

List using `GET /api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/products?page=1&limit=20&search=cotton&category=apparel&sort=newest`. Retrieve using `GET /api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/products/cccccccccccccccccccccccc`.

Submit a draft using `PATCH` to that product URL with `{ "status": "ready_for_review" }`. Return it to draft and edit using `{ "status": "draft", "description": "Revised dummy description." }`. Archive using `{ "status": "archived" }`. List archived records using `?status=archived`. Each request requires the same Bearer token and ownership checks.

## Step 7: supplier management

Suppliers reuse `Organisation` with `type: "supplier"`; there is no separate Supplier model or public supplier creation endpoint. Initial organisation creation/activation and trusted memberships still use the established operator process. Directory discovery is available to active manufacturer members within an active manufacturer organisation. Every endpoint below requires a Bearer token, a fresh active User and Membership, and an active organisation of the correct stored type. Responses and errors have `Cache-Control: no-store`.

### Endpoints and permissions

Every suffix below starts with **`/api/v1/organisations/:organisationId`**. The organisation ID selects the caller's scope; it grants no authority.

| Method and suffix | Required permission / organisation type | Response |
| --- | --- | --- |
| `GET /suppliers` | `manufacturing.manage` / manufacturer | `{ suppliers, pagination }` |
| `GET /suppliers/:supplierId` | `manufacturing.manage` / manufacturer | `{ supplier }` |
| `PATCH /supplier-profile` | `supplier.profile.update` / supplier | `{ supplier }`; only `name` and `country` may change |
| `POST /supplier-relationships` | `manufacturing.manage` / manufacturer | 201 `{ relationship }`; body contains only `supplierOrganisationId` |
| `GET /supplier-relationships` | `manufacturing.manage` / manufacturer | `{ relationships, pagination }`; own outgoing relationships |
| `POST /supplier-relationships/:relationshipId/revoke` | `manufacturing.manage` / manufacturer | `{ relationship }` |
| `GET /manufacturer-relationships` | `supply.manage` / supplier | `{ relationships, pagination }`; own incoming relationships |
| `POST /manufacturer-relationships/:relationshipId/accept` | `supply.manage` / supplier | `{ relationship }` |
| `POST /manufacturer-relationships/:relationshipId/reject` | `supply.manage` / supplier | `{ relationship }` |
| `POST /manufacturer-relationships/:relationshipId/revoke` | `supply.manage` / supplier | `{ relationship }` |
| `POST /products/:productId/material-sourcing` | `manufacturing.manage` / manufacturer | 201 `{ sourcing }` |
| `GET /products/:productId/material-sourcing` | `manufacturing.manage` / manufacturer | `{ sourcing, pagination }` |

`manufacturer` members alone hold `manufacturing.manage`; `supplier` members alone hold `supply.manage`. The only new permission is `supplier.profile.update`, explicitly granted only to `organization_admin`. Supplier administrators may update their own directory name/country, but cannot use relationship or product operations without a suitable membership. Platform administrators have no tenant bypass. Suppliers cannot edit manufacturer products or read manufacturer material-sourcing records through these endpoints.

Directory results contain exactly `id`, `name`, `type`, and `country` from active supplier organisations. Contact email, address, users, memberships, internal fields, and timestamps are excluded using both a database projection and a DTO allowlist. These four directory fields are intentionally discoverable across organisations by authorised manufacturer members. Existing private organisation fields are unchanged.

All list endpoints accept `page` (default 1, maximum 10,000) and `limit` (default 20, maximum 100). Directory listing additionally accepts `search` (1-100 characters, escaped literal case-insensitive substring of name) and `country` (exact country-name match). Relationship lists additionally accept `status`: `pending`, `active`, `rejected`, or `revoked`. Sourcing lists accept pagination only. Unknown, repeated, nested/operator, non-string, and out-of-range query parameters return 400. Directory sorting is name/ID ascending; other lists use creation time/ID descending. Counts and pages are separate queries; totals may move during concurrent activity. Literal directory search may scan the eligible supplier directory.

### Relationship lifecycle and concurrency

`SupplierRelationship` stores immutable manufacturer/supplier organisation references, `initiatedBy`, status, optional `decidedBy`/`decidedAt`, optional `revokedBy`/`revokedAt`, and server creation/update timestamps. These user references are private audit IDs; user accounts are never populated or included in the directory.

| Current state | Action | Authorised side | Next state |
| --- | --- | --- | --- |
| No open relationship | Invite existing eligible supplier | Manufacturer | `pending` |
| `pending` | Accept | Supplier | `active` |
| `pending` | Reject | Supplier | `rejected` |
| `pending` | Cancel/revoke | Either participant | `revoked` |
| `active` | Revoke | Either participant | `revoked` |

`rejected` and `revoked` are terminal; repeated decisions/revocations return 409. A fresh invitation may create a new record after a terminal decision. Historical records remain. There is no arbitrary status PATCH or manufacturer acceptance route. Action POSTs accept no body or `{}` only.

The manufacturer and supplier must be distinct, exist, have their respective stored types, and both be `active` when inviting or changing relationship state. Pending/suspended or wrongly typed organisations are ineligible. A compound **partial unique index** on `{ manufacturerOrganisationId, supplierOrganisationId }` for `pending`/`active` prevents duplicate open relationships, including concurrent invitations. Lifecycle updates atomically match the participant organisation, original status, and internal version, then increment the version. A competing action returns 409 instead of overwriting a decision.

### Material sourcing declarations

`MaterialSourcing` links one existing Product and one active, supplier-approved relationship owned by the same manufacturer. Its small MVP schema contains `productId`, internal `manufacturerOrganisationId`, `supplierRelationshipId`, canonical `materialName`, optional `sourceCountry`, optional positive numeric `quantityKg` (maximum 1e12), fixed `status: "declared"`, internal `createdBy`, and server timestamps. Quantity is expressed only in kilograms; there is no free-form unit or conversion. Country uses the existing country-name validation convention. A unique product/relationship/material-name index prevents duplicate declarations. Multiple suppliers can source the same composition material through different approved relationships.

The product must be in `draft`, and material name must match its existing composition (case-insensitive, trimmed and whitespace-normalized input). The stored name comes from the product. Linking never changes material percentages or product business fields. Supplier data remains an unverified declaration: no evidence, certification result, approval flag, or independent verification is stored here.

Linking executes in a MongoDB transaction, incrementing the active relationship version and setting a private Product `materialSourcingLocked` guard with a product version increment before inserting the declaration. This serializes links with revocations and product edits; all changes roll back on failure. **Once sourced, product composition cannot be replaced in this MVP**, including equivalent `materials` PATCHes. Other product edits and existing product status transitions retain their Step 6 rules. There is no unlink/edit/delete sourcing endpoint or automatic unlock; create a new draft product if composition must change. This avoids orphaned material references without introducing material IDs or evidence workflows.

Sourcing reads are restricted to the product's manufacturer and include a separately resolved current `relationshipStatus` (`pending`, `active`, `rejected`, `revoked`, or `unavailable`). Revoking a relationship blocks new declarations and retains existing sourcing history as `declared`; it never implies current supplier approval or verification. The stored relationship status does not replace fresh organisation eligibility checks for new writes.

Validation/ID errors return 400; authentication failures return 401; missing membership, denied role, or invalid caller organisation return 403; missing/ineligible targets and cross-tenant resources return generic 404s. Duplicate records, invalid transitions, unavailable active relationships, non-draft linking, locked composition, and version conflicts return 409. Unexpected errors use the existing safe 500 envelope. Strict body allowlists reject client-selected owners, roles, audit identities, statuses, timestamps, NoSQL operators, and verification/certification fields.

### Dummy requests and integration requirements

These IDs and names are synthetic. Use existing trusted organisations/products and a separate authenticated representative of each side when integrating; these examples do not create organisations or memberships.

```http
GET /api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/suppliers?search=cotton&country=Sri%20Lanka&page=1&limit=20
Authorization: Bearer <manufacturer-access-token>

POST /api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/supplier-relationships
Authorization: Bearer <manufacturer-access-token>
Content-Type: application/json

{ "supplierOrganisationId": "bbbbbbbbbbbbbbbbbbbbbbbb" }
```

```http
POST /api/v1/organisations/bbbbbbbbbbbbbbbbbbbbbbbb/manufacturer-relationships/cccccccccccccccccccccccc/accept
Authorization: Bearer <supplier-access-token>
Content-Type: application/json

{}
```

After supplier acceptance, link a material already in the manufacturer's draft product:

```http
POST /api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/products/dddddddddddddddddddddddd/material-sourcing
Authorization: Bearer <manufacturer-access-token>
Content-Type: application/json

{
  "supplierRelationshipId": "cccccccccccccccccccccccc",
  "materialName": "Cotton",
  "sourceCountry": "India",
  "quantityKg": 25
}
```

Deploy on a MongoDB replica set or sharded cluster supporting transactions and partial indexes with `$in` (MongoDB 6.0+); Atlas provides the required deployment types. A standalone MongoDB server cannot perform the material-link transaction. The runtime database user needs the established application collection/index/transaction permissions. Startup awaits both new model indexes and fails closed on initialization failure. Implementation and default tests never connect to Atlas or create its collections, indexes, or records.

Step 7 tests use synthetic in-memory driver boundaries, forbid database connections, exercise real HTTP/authentication/RBAC/validators/Mongoose queries, and simulate transaction rollback and competing operations. They verify concurrency predicates and session propagation; they do not replace replica-set integration testing of MongoDB transactions/partial unique indexes before production deployment. In-flight account/membership/organisation suspension has the existing middleware timing limits; request-time checks do not cancel already running work. No notifications, supplier onboarding, bulk import, frontend integration, or certification processing is included.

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
  controllers/productController.ts Trusted product scope, validation, DTO responses
  controllers/supplierController.ts Supplier scope, validation, relationship and sourcing handlers
  middleware/authenticate.ts    Token and database session checks; safe cache headers
  middleware/authorize.ts       Platform actions, current memberships, trusted tenant filters
  middleware/errorHandler.ts
  middleware/notFound.ts
  models/User.ts                User identity and separate platform role
  models/Organisation.ts        Organisation details and type
  models/Membership.ts          Per-organisation user roles and unique membership pair
  models/Product.ts             Textile product schema and tenant/SKU unique index
  models/SupplierRelationship.ts Supplier-approved relationship lifecycle and open-pair index
  models/MaterialSourcing.ts     Product material declarations and unique links
  models/productRules.ts        Shared composition, category, URL and lifecycle rules
  routes/healthRoutes.ts
  routes/authRoutes.ts          Authentication endpoints and rate limits
  routes/administrationRoutes.ts Platform activation and restricted membership updates
  routes/productRoutes.ts       Private manufacturer-owned product CRUD (no deletion)
  routes/supplierRoutes.ts      Directory, profile, relationship and sourcing permissions
  policies/permissions.ts       Explicit deny-by-default platform/organisation action matrix
  services/authService.ts       Hashing, safe profiles, MongoDB session invalidation
  services/authError.ts         Fixed authentication error responses
  services/tokenService.ts      JWT signing and strict verification
  services/administrationService.ts Conditional account activation and membership updates
  services/adminProvisioningService.ts Trusted operator promotion; never exposed over HTTP
  services/productService.ts    Tenant-scoped persistence, DTOs, lifecycle and version checks
  services/supplierService.ts   Safe directory DTOs, relationship CAS, transactional sourcing
  validators/authValidator.ts   Strict public input allowlists and validation
  validators/productValidator.ts Strict product body/query allowlists and normalization
  validators/supplierValidator.ts Strict supplier/profile/action/sourcing body and query validation
  app.ts                        Express app without opening a port
  server.ts                     HTTP listener and shutdown handling
  scripts/diagnoseMongo.ts       Read-only DNS/TCP/TLS and database ping checks
  scripts/provisionAdmin.ts      Explicit, idempotent local operator command; never startup
tests/health.test.mjs            HTTP integration checks
tests/auth.test.mjs              Authentication, privilege injection, JWT/session checks
tests/auth.integration.test.mjs  Optional HTTP checks against an isolated local MongoDB
tests/helpers/authHarness.mjs    Isolated HTTP harness with mocked driver boundaries
tests/rbac.test.mjs              Role matrix, tenant isolation, escalation, activation/provisioning
tests/products.test.mjs          Product validation, lifecycle, concurrency, permissions and tenant isolation
tests/helpers/productHarness.mjs Isolated product driver mocks with mandatory owner-filter assertions
tests/suppliers.test.mjs         Supplier discovery, lifecycle, permissions, declarations and races
tests/helpers/supplierHarness.mjs Scoped driver mocks and isolated transaction rollback double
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

Product tests run real routes, authentication/RBAC, validators, Mongoose queries and casting against in-memory driver mocks, with database connections forbidden. They exercise scoped SKU conflicts, all lifecycle states, terminal archives, full-document composition validation and rounding, literal search, bounded pagination, ownership/audit allowlists, IDOR across organisations (including a member of both), non-manufacturer organisations, denied roles, safe DTO/errors, and simultaneous version-checked writes. The startup tests also verify product index readiness before listening and safe failure on index initialization errors. Default tests do not connect to Atlas or create real products.

To verify the real connection separately, run `npm run db:diagnose`. Success includes `PASS MongoDB connection and read-only ping: textiletrace.` For the application startup check, run `npm start` after building, confirm `MongoDB connected.` appears before the listening message, then request `/api/v1/health` using the command above. Stop with Ctrl+C. No credentials need to be printed or supplied as command-line arguments.

## Development phases

1. Initial setup: server, configuration, health endpoint, build scripts, and checks (complete).
2. MongoDB Atlas connection and configuration (implemented).
3. User, Organisation, and Membership models, validation, and tests (implemented).
4. Secure registration, login, current user, and logout (implemented).
5. Role-based authorization, organisation isolation, restricted membership updates, and trusted provisioning/activation (implemented).
6. Private textile product management, scoped SKU uniqueness, controlled lifecycle, search/pagination, and tenant-safe updates (implemented).
7. Supplier directory and restricted profiles, supplier-approved relationships, and declared material sourcing (implemented).
8. Evidence and certification management (implemented).
9. Private supply chain events (implemented).
10. Versioned public passports and QR generation (implemented).
11. Role-based dashboard APIs (implemented).
12. Backend audit, end-to-end verification, and deployment documentation (implemented).

Step 7 does not implement Evidence, Certification, Supply Chain Events, DPP/QR, or Dashboard modules. Frontend changes remain outside this backend work.

## Step 8 — Evidence and certification

All routes require a bearer JWT and active membership in the organisation named in the URL. The prefix is `/api/v1/organisations/:organisationId/products/:productId`. For supplier and certifier calls, use the caller's organisation ID and the manufacturer's product ID.

| Method | Path after prefix | Access |
| --- | --- | --- |
| POST | /evidence | Product owner manufacturer or actively linked supplier |
| GET | /evidence | Owner manufacturer, submitting supplier, assigned certifier |
| GET | /evidence/:id | Same scope as list |
| PATCH | /evidence/:id | Submitting organisation |
| POST | /evidence/:id/request-review | Submitting organisation |
| POST | /evidence/:id/withdraw | Submitting organisation |
| POST | /evidence/:id/review | Assigned certifier |
| POST | /certifications | Product owner manufacturer |
| GET | /certifications | Owner manufacturer or assigned issuer |
| GET | /certifications/:id | Same scope as list |
| POST | /certifications/:id/review | Assigned issuer |

The existing manufacturer, supplier and certifier membership permissions apply, and the organisation type must match the role. Platform administrator status confers no tenant access. Suppliers see evidence submitted by their organisation. A new supplier submission requires both an active relationship and a matching material sourcing record for the product. Manufacturers can submit directly or link their own active relationship or sourcing record. Pagination accepts `page` and `limit` and defaults to 1 and 20, with a maximum limit of 100. Creates return 201. Invalid inputs return 400, missing/invalid authentication returns 401, and disallowed roles or self-review return 403. Missing and out-of-scope records return 404. Lifecycle conflicts return 409. Responses are private and use `Cache-Control: no-store`.

### Models and lifecycle

- **Evidence** stores product and immutable manufacturer, submitter and optional sourcing identities, declared document metadata, and review, withdrawal and revocation audit fields. `pending_review` starts editable by the submitting organisation and invisible to certifiers. A request for review freezes edits and makes the submission visible to assigned certifiers. The submitting organisation may withdraw while pending. `withdrawn` and `rejected` are terminal. `approved` records a review of the submission. The approving certifier organisation can revoke it while assigned. `revoked` is terminal and retains the original review. The submitting user cannot review their own submission, including through a second membership.
- **Certification** stores the product, manufacturer, claimed issuer, claimant, standard, identifier, supporting evidence and validity dates. It starts `pending_review`. Only the named issuer with an active assignment can reject or verify it. Verification requires approved supporting evidence from the same product and manufacturer, an unexpired claim, and a reviewer who neither created the claim nor submitted its supporting evidence. `verified` is an issuer's independent recorded decision. `expired` is derived from a previously verified claim at midnight UTC on its expiry date. The assigned issuer can revoke a verified or expired claim while preserving the verification audit. `rejected` and `revoked` are terminal. Evidence approval contributes support but grants no certification. Later evidence revocation preserves historical issuer decisions and requires a separate issuer action to revoke a certification.
- **CertifierAssignment** is a product-specific grant scoped to a manufacturer and a certifier organisation. Trusted backend operators must provision it out of band after validating the exact product owner and the intended certifier. The model requires `productId`, `manufacturerOrganisationId`, `certifierOrganisationId`, and an explicit `active: true`. Keep the unique product/certifier index in place and deactivate the same record with `active: false` to remove access. This step includes no provisioning API or production grant. Without a grant, certifiers cannot read or decide on covered submissions and claims. A manufacturer naming an issuer in a claim grants no access.
- Review mutations check expected status and revision. Transactions serialize decisions with assignment deactivation and certification verification with evidence revocation. Submission that links a relationship also uses a transaction. These operations need a MongoDB replica set or a transaction-capable cluster.

### Document handling

This release stores metadata only. Supported declarations use an ASCII PDF basename of at most 120 characters, media type `application/pdf`, and a declared size from 1 byte through 10 MiB. The API accepts no binary content, paths, URLs, or storage keys. It offers no download endpoint. All recorded document attributes are submitter declarations. Reviewers must establish authenticity independently outside this API. A future private storage integration should issue short-lived authenticated upload/download grants after checking tenant scope, validate actual content and size, scan uploads, and store only a server-generated opaque reference and validated metadata.

### Dummy requests and responses

Submit evidence with `POST /evidence`:

```json
{
  "title": "Example cotton declaration",
  "type": "material_declaration",
  "document": { "fileName": "cotton-declaration.pdf", "mediaType": "application/pdf", "sizeBytes": 2048 }
}
```

The 201 response has this shape (selected fields):

```json
{
  "evidence": {
    "id": "507f1f77bcf86cd799439011",
    "status": "pending_review",
    "document": { "fileName": "cotton-declaration.pdf", "mediaType": "application/pdf", "sizeBytes": 2048, "availability": "metadata_only" }
  }
}
```

Send an empty body or `{}` to `/evidence/:id/request-review` or `/evidence/:id/withdraw`. To record a review, send `{"decision":"approve","comments":"Reviewed the independently obtained declaration."}` to `/evidence/:id/review`. Its decisions are `approve`, `reject` and `revoke`.

Submit a claim with `POST /certifications`:

```json
{
  "issuerOrganisationId": "507f1f77bcf86cd799439012",
  "standard": "Example Textile Standard",
  "certificateIdentifier": "EXAMPLE-001",
  "evidenceIds": ["507f1f77bcf86cd799439011"],
  "issueDate": "2026-01-01",
  "expiryDate": "2099-01-01"
}
```

The 201 response wraps the claim as `{"certification":{"id":"507f1f77bcf86cd799439013","status":"pending_review"}}` (selected fields). Each claim requires 1–20 distinct supporting submissions. To record an issuer decision, send a `decision` of `verify`, `reject`, or `revoke` with optional `comments` to `/certifications/:id/review`.

## Step 9 — Private supply chain events

The product timeline records declarations for sourcing, processing, manufacturing, packaging, and logistics. A `SupplyChainEvent` stores the product, manufacturer, recording user and organisation, occurrence and recording times, optional country/location/notes, and optional references to material sourcing, a supplier relationship, or evidence. The server derives ownership and recording identities from the authenticated request and scoped records. An evidence link leaves the existing evidence and certification statuses unchanged.

Every endpoint requires a bearer JWT and active membership of the correct role and organisation type. Use `/api/v1/organisations/:organisationId/products/:productId` as the prefix. Supplier callers use their own organisation ID and the manufacturer's product ID.

| Method | Path | Scope |
| --- | --- | --- |
| POST | /supply-chain-events | Owning manufacturer or a supplier recording sourcing or processing through its own active relationship and matching material sourcing |
| GET | /supply-chain-events | Manufacturer timeline for its own product or only the supplier organisation's own submissions |
| GET | /supply-chain-events/:id | Same scope as list |
| POST | /supply-chain-events/:id/void | Recording organisation only. Supplier writes require the original relationship to remain active |

List results include recorded and voided events. Sort order is newest `occurredAt` first, with descending ID as the tie-breaker. Query parameters are `page` (default 1, max 10000), `limit` (default 20, max 100), and optional `type` from the event type allowlist. Archived timelines remain readable. Archive blocks new events, voids, and corrections. Supplier relationship revocation blocks further supplier writes and preserves the supplier organisation's own historical reads. Platform administrators, organisation administrators, certifiers, and retailers have no additional event access through those roles.

Manufacturers may provide a matching relationship and sourcing record, a sourcing record alone (its relationship is inferred), or a relationship alone. The relationship must be active when recording a linked event. Suppliers must provide both IDs. A linked evidence record must belong to the same product and manufacturer and be pending review or approved at recording time. A supplier may link only its own organisation's evidence. The reference is historical and may later point to evidence whose status has changed.

### Record and correct an event

Example body for `POST /supply-chain-events`:

```json
{
  "type": "manufacturing",
  "occurredAt": "2025-03-12T08:00:00Z",
  "country": "Sri Lanka",
  "location": "Kandy",
  "notes": "Fabric assembly completed."
}
```

The API returns 201 with an `event` object. Selected fields:

```json
{
  "event": {
    "id": "507f1f77bcf86cd799439011",
    "type": "manufacturing",
    "status": "recorded",
    "occurredAt": "2025-03-12T08:00:00.000Z"
  }
}
```

Occurrence timestamps must be UTC ISO timestamps with seconds and optional three-digit milliseconds, and cannot be in the future. Country uses the product country convention. Location allows 120 characters, notes allow 1000, and a void reason allows 500. The API rejects unknown fields and caller-supplied audit fields.

Event content is immutable. Void an event with `POST /supply-chain-events/:id/void` and `{"reason":"Occurrence time was incorrect"}`. To correct it in the same operation, include a `replacement` object shaped like a create request. Supplier replacements must use the original relationship. A 200 response contains the voided `event` and, when requested, the new `replacement`. Each stores a reference to the other. Voiding preserves the original content and records the reason, actor, and time. A repeated or conflicting void returns 409.

Writes use a MongoDB transaction. Product and supplier relationship version checks serialize writes with archiving and revocation. An event status and version predicate permits one successful void, and a failed replacement rolls back the original void. Transactions require a replica set or a transaction-capable cluster.

Responses use `Cache-Control: no-store` and explicit event fields. Invalid input returns 400, failed authentication returns 401, denied permissions return 403, missing or out-of-scope resources return 404, and lifecycle conflicts return 409. Default tests use synthetic driver doubles for rollback and concurrency checks. The timeline remains private, with public passport publication, QR, retail/customer events, and frontend integration reserved for later steps.

## Step 10 — Digital Product Passports and QR codes

Each product can have one passport. The database enforces a unique product/manufacturer pair and a globally unique 32-character random public identifier. A draft starts at version 0 and is private. Publish and withdraw each increment the version and record the actor and time. The public identifier stays the same on republish. Product ownership and audit identities come from scoped server records.

### API

Private prefix: `/api/v1/organisations/:organisationId/products/:productId/passport`. All management calls require a bearer JWT, an active manufacturer organisation, and a membership with `manufacturing.manage`. Platform administration grants no implicit access.

| Method | Path relative to private prefix | Behavior |
| --- | --- | --- |
| POST | / | Prepare a draft with an empty body or `{}`. Returns 201 on creation or 200 with the existing passport. |
| GET | / | Retrieve management status, version, identifiers, and publication/withdrawal audit fields. |
| POST | /preview | Preview the proposed current public fields with an empty body, `{}`, or `{"certificationIds":["507f1f77bcf86cd799439012"]}`. Preview also works before a draft exists. |
| POST | /publish | Publish a draft or a withdrawn passport after validating the current product and approved content. |
| POST | /withdraw | Withdraw a published passport. Accepts `{"expectedVersion":1}`. |

| Method | Public path | Behavior |
| --- | --- | --- |
| GET | /api/v1/passports/:publicId | Return the currently published public view. |
| GET | /api/v1/passports/:publicId/qr | Render the public frontend URL as an SVG QR code. |

Public endpoints return 404 for draft, withdrawn, unknown, archived-product, or inactive-manufacturer passports. They share an in-memory limit of 120 requests per minute per socket IP and send `Cache-Control: no-store`. Management mutations return 409 for conflicting state/version or invalid publication data. A malformed identifier or malformed request body returns 400.

### Publication and public data

Example body for the first `POST /publish`:

```json
{
  "expectedVersion": 0,
  "approvePublicFields": true,
  "certificationIds": ["507f1f77bcf86cd799439012"]
}
```

`approvePublicFields` explicitly clears the previewed core field categories for publication. Check the preview before publishing. The server takes a fresh snapshot on every publish, so the snapshot reflects the product at publication time. Publication requires a non-archived product, a valid name, SKU, category, country of manufacture and composition, and an active manufacturer with a valid organisation name. The product revision participates in the publication transaction so concurrent product edits or archiving cannot overwrite the result. Passport updates compare the caller's expected version and the required prior status. To refresh published content, withdraw first and then republish with the new version and approvals.

The public snapshot includes the product name, SKU, category, country of manufacture, declared material names and percentages, and manufacturer name. Certification is opt-in for each claim. Omit `certificationIds` or send an empty array to publish without certifications. A selected claim must be verified, currently valid, issued by an active certifier organisation, and supported by approved evidence belonging to the same product and manufacturer. A public view returns only the selected certification standard, certificate identifier, issuer name, validity dates, and verified status. Each read rechecks the current certification, issuer, and supporting evidence, so revocation, expiry, issuer suspension, or evidence revocation removes the certification from subsequent public responses. The rest of the snapshot stays fixed until republished.

Supplier relationships, sourcing, supply-chain events, evidence records, contact details, product descriptions and images, internal identifiers, review comments, storage details, and user or membership data are excluded from the public DTO. Supplier sourcing and timeline entries require a separate explicit disclosure mechanism. Material composition is a manufacturer declaration. A certification included on the passport does not independently certify the rest of the snapshot.

### QR configuration

Set `PUBLIC_PASSPORT_FRONTEND_URL` to the deployed frontend **origin**, for example `https://passport.example.invalid`. The generated URL is `<origin>/passport/<publicId>`. Use HTTPS outside development. Development permits HTTP for `localhost`, `127.0.0.1`, or `[::1]`. The origin accepts one trailing slash and cannot include credentials, paths, queries, or fragments. A missing configuration leaves JSON passport retrieval available without a frontend URL and returns 503 from the QR endpoint for a published passport. Request host and forwarding headers do not affect the QR payload. The configured origin receives CORS access to public passport routes only, unless it is also configured as the application frontend. To keep printed codes usable, preserve the configured frontend origin or maintain redirects when it changes. This step leaves frontend wiring to the public JSON API for separate work.

### Verification and database setup

Startup initializes the passport collection and its unique indexes before accepting traffic. Publishing uses a transaction and requires a replica set or transaction-capable cluster. The default tests exercise real HTTP middleware, validation and Mongoose queries with synthetic driver doubles. Index enforcement, transaction isolation and competing writes still need validation against an isolated local replica set before production rollout.

## Step 11 — Role-based dashboard APIs

All dashboards are read-only, require a bearer JWT, and reject query filters and request bodies. Responses use `Cache-Control: no-store`. Tenant routes require current active membership and the matching active organisation type. The route organisation ID selects the scope and cannot grant access. Platform administrators gain tenant dashboard access only through a qualifying membership of their own.

| GET path | Required permission |
| --- | --- |
| /api/v1/dashboard/admin | `platform.dashboard.read` (platform administrator only) |
| /api/v1/organisations/:organisationId/dashboard/manufacturer | `manufacturing.manage` in an active manufacturer organisation |
| /api/v1/organisations/:organisationId/dashboard/supplier | `supply.manage` in an active supplier organisation |
| /api/v1/organisations/:organisationId/dashboard/certifier | `certification.manage` in an active certifier organisation |
| /api/v1/organisations/:organisationId/dashboard/retailer | `retail.manage` in an active retailer organisation |

### Response fields and metrics

Each response has `role`, UTC `generatedAt`, and a `metrics` object. Tenant responses include `organisationId`. Recent activity, where supported, is limited to five entries. A zero represents a database count with no matching records. Multiple queries may reflect slightly different instants during concurrent changes.

| Role | Metrics and additional fields |
| --- | --- |
| Administrator | `users`: `total`, `active`, `pendingActivation`. `organisations`: `total`, `byType` and `byStatus` with all supported keys. `products.total`. `passports`: `published` and `withdrawn`. `evidence`: `pendingReview`, `approved`, `rejected`, `revoked`, `withdrawn`. `certifications`: `pendingReview`, `verifiedRecords`, `rejected`, `revoked`. |
| Manufacturer | `products`: `total`, `draft`, `readyForReview`, `archived`. `supplierRelationships`: `pendingInvitations` and `active`. `materialSourcingRecords`, `evidenceAwaitingReview`, `verifiedCertifications`, and `passports` with `published` and `withdrawn`. `recentActivity` contains only event type, status, occurrence time and recording time. |
| Supplier | `manufacturerRelationships`: `pendingInvitations`, `active`, `rejected`, and `revoked`. `materialSourcingRecords` and `submittedSupplyChainEvents`. `recentActivity` contains only relationship activity type, current status and last lifecycle timestamp. |
| Certifier | `pendingReviews` and `completedReviewDecisions` each split into `evidence` and `certifications`. `certifications`: `verified`, `rejected`, `revoked`, and `expired`. |
| Retailer | `activeRetailerMemberships` counts memberships with the active status and retailer role in the current organisation. `profile` contains organisation name and country. |

Administrator review and passport counts use stored states. Manufacturer evidence counts require a submitted review request. Manufacturer verified certification counts exclude expired claims. Supplier sourcing follows only the supplier's own relationship records and matching manufacturer ownership, including historical participation. Supplier event totals include voided submissions to preserve the history count.

Certifier metrics require an active assignment naming the exact product and its active manufacturer. The evidence queue counts requested reviews, and completed evidence counts include only decisions by the current certifier organisation. Certification counts include only claims naming that issuer. Previously verified claims with an elapsed expiry date count as expired. Completed counts count each decided record once, including revoked records. Dashboard certification counts describe review records. Public passport eligibility is evaluated separately by the public passport endpoint.

Retailer inventory, distribution links, manufacturer-private products, and a retailer passport catalogue are outside this step. Private records, contact details, credentials, review comments, evidence filenames, and activity record identifiers are excluded from all responses.

Example dummy response from `GET /api/v1/organisations/507f1f77bcf86cd799439011/dashboard/supplier`:

```json
{
  "role": "supplier",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "organisationId": "507f1f77bcf86cd799439011",
  "metrics": {
    "manufacturerRelationships": { "pendingInvitations": 1, "active": 2, "rejected": 0, "revoked": 0 },
    "materialSourcingRecords": 3,
    "submittedSupplyChainEvents": 2
  },
  "recentActivity": [
    { "type": "manufacturer_relationship", "status": "active", "occurredAt": "2025-12-14T08:00:00.000Z" }
  ]
}
```

Aggregation scopes are applied in MongoDB before counting or joining records. Support indexes cover assignment lookup, supplier sourcing, and recent manufacturer activity. The default suite uses synthetic collections at the MongoDB driver boundary. Verify aggregation plans and index use against a dedicated local MongoDB database before relying on production performance.

## Step 12 — Backend verification and frontend handoff

### Architecture

`src/server.ts` validates startup dependencies, connects to MongoDB with TLS for normal application runs, awaits critical indexes, and opens the Express listener. `src/app.ts` mounts APIs, CORS, JSON parsing, and error handling. `routes/` applies JWT and RBAC middleware before delegating to controllers or services. `validators/` normalizes allowlisted request data. `services/` scopes database queries and applies workflow transitions. `models/` defines MongoDB schemas and indexes. `tests/` covers the mounted HTTP app and driver boundaries, and `tests/helpers/` provides synthetic fixtures and the isolated database guard.

A short-lived bearer JWT carries identity and session version. The server loads current account status, role, and organisation membership from MongoDB. Logout increments the session version and invalidates previously issued tokens on subsequent requests. Product ownership and allowed relationships or assignments are checked by each resource service. Platform administrators have an explicit platform grant and require a qualifying membership for private tenant operations. JSON bodies are capped at 1 MiB. Auth and public passport rate limits use per-process socket IP counters. Production requires an HTTPS application frontend origin.

### Implemented endpoint map

All paths are under `/api/v1`. In the table, `O` stands for `/organisations/:organisationId`, and `P` stands for `O/products/:productId`. See Steps 4–11 above for payloads, role requirements, and workflow transitions.

| Area | Methods and paths |
| --- | --- |
| Health | GET `/health` |
| Account | POST `/auth/register`, `/auth/login`, `/auth/logout`; GET `/auth/me` |
| Administration | POST `/admin/users/:userId/activate`; PATCH `O/memberships/:membershipId` |
| Products | GET and POST `O/products`; GET and PATCH `P` |
| Supplier directory and profile | GET `O/suppliers`, `O/suppliers/:supplierId`; PATCH `O/supplier-profile` |
| Supplier relationships | GET and POST `O/supplier-relationships`; POST `O/supplier-relationships/:relationshipId/revoke`; GET `O/manufacturer-relationships`; POST `O/manufacturer-relationships/:relationshipId/accept`, `/reject`, or `/revoke` |
| Sourcing | GET and POST `P/material-sourcing` |
| Evidence | GET and POST `P/evidence`; GET and PATCH `P/evidence/:id`; POST `P/evidence/:id/request-review`, `/withdraw`, or `/review` |
| Certification | GET and POST `P/certifications`; GET `P/certifications/:id`; POST `P/certifications/:id/review` |
| Supply chain | GET and POST `P/supply-chain-events`; GET `P/supply-chain-events/:id`; POST `P/supply-chain-events/:id/void` |
| Passports | GET and POST `P/passport`; POST `P/passport/preview`, `P/passport/publish`, `P/passport/withdraw`; public GET `/passports/:publicId` and `/passports/:publicId/qr` |
| Dashboards | GET `/dashboard/admin`, `O/dashboard/manufacturer`, `O/dashboard/supplier`, `O/dashboard/certifier`, `O/dashboard/retailer` |

Error bodies use `{"error":{"message":"..."}}`. Malformed requests use 400, invalid authentication uses 401, denied access uses 403, missing or scoped-out resources generally use 404, and write conflicts use 409. Rate limits use 429. A published passport QR request returns 503 when its frontend origin is unset. Unexpected server errors return a generic 500. If a response has already started, the server logs a generic message and closes the response.

### Isolated MongoDB integration tests

From `backend/`, run `npm run typecheck`, `npm run build`, and `npm test` for the standard suite. It includes the end-to-end HTTP workflow with database doubles. The live integration tests skip unless explicitly opted in.

Use an existing MongoDB binary or disposable container and a dedicated, empty data directory. For example, on a machine with `mongod` and `mongosh` already installed, run these commands in two PowerShell windows:

```powershell
$testData = Join-Path ([IO.Path]::GetTempPath()) ('textile-trace-mongo-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testData | Out-Null
mongod --bind_ip 127.0.0.1 --port 27018 --replSet textile-trace-test --dbpath $testData
```

```powershell
mongosh 'mongodb://127.0.0.1:27018/?directConnection=true' --eval 'rs.initiate({_id:"textile-trace-test",members:[{_id:0,host:"127.0.0.1:27018"}]})'
$env:TEXTILE_TRACE_TEST_MONGODB_URI = 'mongodb://127.0.0.1:27018'
$env:TEXTILE_TRACE_RUN_MONGODB_TESTS = '1'
npm run test:integration
Remove-Item Env:TEXTILE_TRACE_RUN_MONGODB_TESTS
Remove-Item Env:TEXTILE_TRACE_TEST_MONGODB_URI
```

Wait for the new replica set to elect its primary before running the tests. The URI must target a literal loopback address and an explicit port, without a database name, credentials, or options. The suite uses a direct connection and checks for a writable single-node replica set named `textile-trace-test` before writing. Do not point this at a tunnel, shared deployment, or Atlas. Each test creates a new `textile_trace_test_<random>` namespace and checks that it is empty before creating collections. The suite leaves its synthetic records in the disposable instance and performs no database drops. It never uses `MONGODB_URI` to connect.

The live suite verifies real unique indexes, duplicate-key behavior, auth and logout persistence, concurrent supplier invitations and material sourcing rollback, correction commits and rollback, passport publication concurrency, and dashboard aggregation. Initial manufacturer membership and product-specific certifier assignment are provisioned as synthetic trusted fixtures. Application HTTP routes perform the remaining workflow. Production Atlas settings and data are outside the test scope.

### Deployment readiness

- Use `npm ci`, review `npm audit`, and run both test suites before release.
- Verify a staging replica set, its indexes, and dashboard query plans using staging data. Configure Atlas TLS, least-privilege database credentials, and approved network access.
- Supply `NODE_ENV=production`, an HTTPS `FRONTEND_URL`, a private `JWT_SECRET`, and `MONGODB_URI` through deployment configuration. Set `PUBLIC_PASSPORT_FRONTEND_URL` if issuing QR codes. Confirm the frontend serves `/passport/:publicId` and reads the public JSON API.
- Provision accounts, memberships and certifier assignments through the documented trusted workflows. Configure operational monitoring and verify rate limiting at the edge when using multiple processes or a reverse proxy.
- Evidence attachments remain metadata-only. Supplier sourcing and timeline records remain private pending disclosure controls. Retail inventory, frontend wiring, and platform-wide audit logging remain separate work. Request-time authorization does not cancel work already in flight.
