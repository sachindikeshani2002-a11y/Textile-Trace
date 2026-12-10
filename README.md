# ThreadTrace

A responsive textile Digital Product Passport demonstration built from scratch with React, TypeScript, Vite, Tailwind CSS, React Router, Lucide, Recharts, React Hook Form, Zod and qrcode.react.

## Run locally

Requires Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173. On Windows with restricted PowerShell execution policy, use `npm.cmd` instead of `npm`.

```sh
npm run build
npm run lint
npm test
npm run smoke
```

The production output is `dist/`. Configure your host to serve `index.html` for application routes. QR labels support this computer, a reachable Wi-Fi address or a configured hosted website origin; see the phone demo instructions below.

## QR scanning and phone demo

Open `/scan` without signing in. Choose **Start camera** for live scanning or **Choose QR image** for a gallery photo or screenshot (PNG, JPEG or WebP, up to 12 MB). The scanner reads the image on the device; it does not upload it. A recognized published product shows **View product passport**. Unrelated links, unreadable images and unavailable passports show recovery messages. Camera controls include stop and front/back selection; camera tracks stop after a result, when the page is hidden, and when leaving the scanner.

For a phone demo on the same Wi-Fi:

```sh
npm run dev:network
```

1. On this computer, open `http://127.0.0.1:5173/login` and enter the demo workspace.
2. Open Digital Passports → QR studio and select a published product. The studio detects a Wi-Fi address when the server listens on the network. Choose **Use Wi-Fi address** if necessary.
3. Point your phone's normal Camera app at the QR label and tap its link. Both devices must use the same Wi-Fi, with this computer running and reachable through the local firewall. QR photo selection also works from the phone at that address.
4. On this computer, test an image by downloading a QR PNG and choosing it at `/scan`.

Browser live-camera access requires HTTPS, with a localhost exception for development on this computer. An HTTP Wi-Fi address supports gallery reading and opening a passport from the phone's normal Camera app, but not live camera access inside the phone's browser. For that, deploy behind valid HTTPS. The QR studio accepts your hosted website origin; alternatively configure `VITE_PUBLIC_BASE_URL=https://your-website.example` at build time.

The Vite development and preview servers include a **local demo publication bridge**, not a production business API. The localhost workspace synchronizes published product fields, public lifecycle events and approved public evidence metadata to `/api/public-passports`, persisted in the ignored `.public-passports.local` file. Phones read this shared snapshot without browser localStorage. Private review notes, attachments, supplier email addresses, users, invitations and audit data are excluded. Only same-origin requests from this computer can write. Product publishing, editing and unpublishing update the snapshot while the local workspace is open. A static `dist/` deployment has no such API and retains the original browser-only demo behavior; connect a real authenticated publication backend for production and newly created products across devices. The separate `backend` branch currently provides authentication/RBAC foundations, not product passport APIs.

## Temporary public HTTPS test link

`npm run build` followed by `npm run serve:https-demo` serves the production build on `127.0.0.1:4173`. The server includes same-origin camera permission headers and read-only published passport metadata, using the local published snapshot when available. Only production assets are exposed; source files, hidden files and publication writes are rejected.

Expose this origin through an official Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:4173 --protocol http2`). Open the printed HTTPS URL followed by `/scan` directly in Safari or Chrome on the phone, then allow camera access. Generate labels from the same HTTPS site's `/app/qr`, or set that origin in the local QR studio. Gallery images must contain links for that same website.

This is a temporary testing endpoint, not a permanent hosting deployment. Keep the production test server, tunnel, computer and Internet connection running. The hostname changes when the tunnel is restarted. Public catalog updates still come from the localhost workspace; the HTTPS copy cannot write to the computer's published catalog. A stable deployment requires a hosting account or enabling Sites in the workspace.

## Demo access

Open `/login`. Use `demo@threadtrace.example` and `threadtrace`, or any valid email and password of at least eight characters. Choose Manufacturer, Supplier, Reviewer, Retailer or Administrator. The header role selector lets you explore each role without creating external accounts. This is deliberately simulated access, not secure authentication.

## Connected walkthrough

1. Sign in as Manufacturer. Open Product Library → Add product. Complete the eight-step form, choose a supply partner and save. The product is persisted as a draft and receives a sourcing document request.
2. Switch to Supplier. Open Document Requests and choose Upload on the new product request. Select a real PDF, PNG or JPEG under 2 MB and enter its metadata. Submission updates the request and creates an unreviewed evidence record.
3. Switch to Reviewer. Open Evidence Vault → Review queue, inspect the attachment and add a note. Approve it or request changes. Approval updates the shared evidence record.
4. Switch to Manufacturer. Open Digital Passports, find the product, and Publish. Publication requires an approved evidence record. Unpublish hides its public story again.
5. Open QR studio, choose the product, download a real QR PNG, copy the public URL or print the label.
6. Switch to Retailer. Explore product access and the public passport. A local sample scan can be recorded in the retailer workspace.
7. Open the public passport URL without signing in. Explore the story, materials, approved public evidence, care and repair, and circularity sections.
8. Switch to Administrator and review the audit trail. Invite a demo collaborator, copy the local acceptance link, manage user roles, or disable a demo account.

## Screen and route inventory

All **42** screen experiences have routes, including the public QR scanner; add/edit is one shared form, and customer sections use one parameterized route. Some advanced details are simplified as listed under limitations.

| Area | Routes |
| --- | --- |
| Public (5) | `/`, `/about`, `/how-it-works`, `/discover`, `/scan` |
| Authentication (3) | `/login`, `/register`, `/forgot-password` |
| Overview (2) | `/app/overview`, `/app/sustainability` |
| Products (4) | `/app/products`, `/app/products/:id`, `/app/products/new` or `/app/products/:id/edit`, `/app/products/:id/lifecycle` |
| Passports (3) | `/app/passports`, `/app/passports/:id`, `/app/qr?product=:id` |
| Supply chain (3) | `/app/supply-chain`, `/app/suppliers`, `/app/events` |
| Evidence (4) | `/app/evidence`, `/app/certifications`, `/app/evidence/:id`, `/app/reviews` |
| Supplier (3) | `/app/supplier`, `/app/requests`, `/app/upload` |
| Retailer (3) | `/app/retailer`, `/app/analytics`, `/app/retailer-products` |
| Administration (4) | `/app/admin`, `/app/users`, `/app/invitations`, `/app/audit` |
| Customer passport (5) | `/passport/:id`, `/passport/:id/materials`, `/passport/:id/certifications`, `/passport/:id/care`, `/passport/:id/circularity` |
| Settings (3) | `/app/settings`, `/app/integrations`, `/app/profile` |

## Architecture

- `src/data.ts`: typed products, evidence, supply partners, lifecycle events, requests, users, invitations, audit entries and synthetic scan records. Seed includes 12 products, 6 partners, 8 evidence records, 15 lifecycle events and 5 roles.
- `src/store.tsx`: React context state with a replaceable `demoService` persistence boundary. Mutations write to localStorage and append audit events. Data survives reloads on the same origin.
- `src/components/`: reusable visual primitives and responsive workspace shell.
- `src/pages/`: domain-focused pages, rather than one large application component.
- `src/App.tsx`: routing, demo session checks and selected role gates.
- `src/styles.css`: theme tokens, responsive layouts, focus states and print label rules; Tailwind is configured through its Vite plugin.

## Working capabilities

Product creation and editing, search, category/material/status filters, pagination, grid/table view, table bulk selection, source partner creation, supply-chain node inspection, event creation, evidence uploads and file validation, document preview/download, review notes and state transitions, publication gating, draft visibility, public passport sections, QR generation/download/printing, invitation creation/revocation/acceptance, local profile registration, role switching, user role changes and status changes, audit search/date filtering/export, synthetic analytics, exports, settings, notifications and toast feedback.

## Limits and honest demo boundaries

- Local browser storage is not a backend, a secure identity service, or an immutable audit log. Role gates demonstrate UI access only; they do not protect local data. Disable-user changes manage sample records, not authentication credentials.
- Sample certifications are fictional. Human approval in this demo is a workflow state, not third-party verification. No blockchain, government certification, AI scoring, or measured environmental savings are claimed.
- Supplier workspaces show shared demonstration data; multi-tenant isolation is not implemented.
- File attachments are base64-encoded in localStorage and limited to 2 MB each. Browser quota limits apply. This is unsuitable for real or sensitive documents.
- Photography and Google Fonts require internet access. Product photos are illustrative Unsplash images, with some reused across sample products.
- No email is sent. Recovery and invitations are explicitly local demonstrations. No ERP, Shopify, CSV import or real analytics integration is connected. Live camera and gallery QR reading are implemented; scan analytics remain synthetic. JSON exports work; integration cards explain the remaining backend work.
- The traceability visualization is a connected node diagram, not an accurate geographic map. Trend history and scan events are synthetic and labeled accordingly.
- Product image upload uses a URL rather than file storage. Product gallery uses one primary photograph per sample product. Several advanced brief details (multi-fibre composition editing, collection filter, full lifecycle actor/date filtering, branded logo upload and real password changes) remain simplified.
- Phone cameras can open QR passport links at the same-Wi-Fi demo address or an accessible deployment. In-browser camera scanning on a phone needs HTTPS. QR PNG downloads contain the code; print produces the styled label.
- Clear `threadtrace-demo-v1`, `tt-role`, `tt-auth`, `tt-preferences` and `tt-qr-base` from localStorage to reset the browser demonstration. Remove `.public-passports.local` with the server stopped to reset the published snapshot to the public seed.

## Visual verification

Verified: TypeScript and production build (`npm run build`), ESLint (`npm run lint`), 33 tests (`npm test`), and server rendering for 43 routes covering 42 screen experiences plus edit (`npm run smoke`). QR checks cover real image decoding, accepted/rejected passport URLs, image limits, camera cleanup and cancellation, public metadata filtering, HTTP bridge access checks, persistence, unpublishing and service failure handling. Browser checks verified valid gallery QR → product result → public passport, rejected unrelated QR links, unreadable image recovery, a Wi-Fi passport URL without a login, and automatic Wi-Fi label setup. A targeted minimatch override patches lint tooling; the lint check passes with it.

Responsive layouts target desktop, tablet and narrow mobile screens. Physical camera capture and scanning on an actual phone have not been verified; camera lifetime is tested using controlled media/decoder substitutes. Production build emits existing annotation warnings from Zod; vendor chunks are separated to keep individual chunks below the default size warning threshold.
