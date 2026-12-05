# Textile Trace Backend

Backend foundation for Textile Trace, a role-based textile Digital Product Passport platform. Step 1 provides only an HTTP server and a public health check. Database connectivity and business APIs are reserved for later steps.

## Technology stack

- Node.js 22 or newer and npm
- Express.js with TypeScript and ES modules
- CORS middleware and dotenv environment loading
- tsx for development reloads; TypeScript compiler for production builds
- Node.js test runner for HTTP checks

## Installation

Run all commands from the existing backend directory:

```sh
cd backend
npm install
```

On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

## Environment configuration

The server works with development defaults without an `.env` file. Optionally copy `.env.example` to `.env` inside `backend/` and adjust values:

```ini
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://127.0.0.1:5173
```

Existing process environment variables take precedence over `.env`. `PORT` must be an integer from 1 to 65535. `NODE_ENV` accepts `development`, `test`, or `production`. `FRONTEND_URL` must be an HTTP(S) origin without credentials, a path, query, or fragment. Invalid settings fail at startup.

Development and test environments allow both `http://127.0.0.1:5173` and `http://localhost:5173`, plus the configured `FRONTEND_URL`. Production allows only the configured origin. Requests without an Origin header, such as command-line health checks, are supported. CORS is browser access configuration; it does not replace authentication.

No credentials or database variables are needed. Real `.env` files, dependencies, build output, caches, and temporary files are ignored by `backend/.gitignore`.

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

`GET /api/v1/health` is public and requires neither authentication nor a database. A successful request returns HTTP 200 with JSON:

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
  controllers/healthController.ts
  middleware/errorHandler.ts
  middleware/notFound.ts
  models/                       Placeholder for later steps
  routes/healthRoutes.ts
  services/                     Placeholder for later steps
  validators/                   Placeholder for later steps
  app.ts                        Express app without opening a port
  server.ts                     HTTP listener and shutdown handling
tests/health.test.mjs            HTTP integration checks
```

Local TypeScript imports use `.js` extensions so compiled output runs directly as Node.js ES modules. Placeholder folders contain only `.gitkeep` files.

## Verification

```sh
npm run typecheck
npm test
```

`npm test` builds the backend and tests health responses, both frontend origins and their preflight requests, rejected origins, unknown routes, malformed JSON, and body size limits using a temporary local HTTP port. Tests do not use a database.

## Development phases

1. Initial setup: server, configuration, health endpoint, build scripts, and checks (this step).
2. MongoDB Atlas connection and configuration (next step, not implemented).
3. Later approved steps: authentication and organisation permissions; products and supplier evidence; certification review and traceability; versioned public passports, dashboards, and audit logging. Define those API contracts against the existing frontend structures when each step is approved.

The frontend routes and data types were inspected read-only from the `frontend` Git branch. No frontend integration or UI changes are part of Step 1.
