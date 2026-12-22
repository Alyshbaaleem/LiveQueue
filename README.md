# QueueFlow

Real-time, multi-tenant queue management for clinics and salons—customers scan a QR code to take a token and track their live turn without installing an app.

**Live Demo:** [LIVE_URL]([https://LIVE_URL](https://livequeue-client.vercel.app)

## Screenshots

| Staff Dashboard | Customer Join | Live Ticket |
| --- | --- | --- |
| ![Staff dashboard showing now serving, waiting list, and walk-in form](docs/Screenshots/dashboard.png) | ![Mobile customer join form with name and required phone](docs/Screenshots/join.png) | ![Live customer ticket showing token number, people ahead, and estimated wait](docs/Screenshots/ticket.png) |
| **Staff Dashboard** — Serve, call next, cancel, and add walk-ins live. | **Customer Join** — Scan QR to join with name and phone validation. | **Live Ticket** — Real-time token status, people ahead, and wait estimate. |

| Owner Settings | Printable QR Poster | Automated Tests |
| --- | --- | --- |
| ![Owner settings with staff management, join code rotation, and public join switch](docs/Screenshots/ownerSetting.png) | ![Printable QR poster with business name and join URL](docs/Screenshots/print-qr.png) | ![Terminal output showing 45 passing backend unit and Atlas integration tests](docs/Screenshots/tickets.png) |
| **Owner Settings** — Manage staff accounts, rotate join code, and toggle QR join. | **Printable QR Poster** — Reception poster ready for browser printing. | **Automated Tests** — Backend unit and MongoDB Atlas integration suite passing. |

## How It Works

1. The business owner prints or shares the reception QR poster (`/join/<slug>#c=<joinCode>`).
2. A customer scans the code, enters their name and phone number, and receives a unique token number.
3. The browser stores a one-time `publicToken` and opens `/t/<slug>` over Socket.io for live position and wait-time updates.
4. Staff call, complete, cancel, or mark no-shows in real time; the customer gets an alert when their turn is near (`positionAhead <= 2`) and when called.

## Features

- **Staff Queue Console (`/dashboard`):** Call next, complete, no-show, cancel, add walk-ins, collapse finished tickets, and recover automatically after reconnects.
- **Customer Self Check-In (`/join/:slug` & `/t/:slug`):** Mobile-first flow, automatic redirect to active tickets, live people-ahead/wait estimates, near-turn banner, and terminal-state cleanup.
- **Owner Controls (`/settings` & `/print-qr`):** Manage staff accounts (`POST`/`PATCH`), rotate the join code with confirmation, toggle QR joining on/off, and print a clean QR poster.
- **Daily Rollover & Atomic Numbering:** Atomic `Counter.$inc` token numbers and timezone-aware midnight rollover (`Asia/Karachi` default).

## Tech Stack

- **Frontend:** React 19, Vite 8, Tailwind CSS v4, React Router v8, `socket.io-client` v4, `qrcode.react`, Vitest
- **Backend:** Node.js, Express 5, MongoDB / Mongoose 9, Socket.io v4, Zod 4, JWT (`jsonwebtoken`), `bcryptjs`, `helmet`, `express-rate-limit`
- **API Contract:** [server/API_CONTRACT.md](server/API_CONTRACT.md)

## Architecture

```text
  [Staff Browser] ── REST + JWT / Socket (staff:<businessId>) ──┐
                                                                ├──▶ [Express 5 + Socket.io v4] ──▶ [MongoDB Atlas]
  [Customer Mobile] ── REST + X-Ticket-Token / Socket (ticket:<id>) ┘
```

- **State & Real-Time Sync:** REST responses are authoritative; Socket.io broadcasts `ticket:created`, `ticket:updated` (with `serverTime` ordering), and `ticket:near`, while clients buffer in-flight events and refetch on reconnect.

## Security Notes

- **Tenant Isolation:** `businessId` on all staff REST and socket operations is read exclusively from the verified JWT—never from request bodies, params, or queries.
- **Hashed Ticket Tokens:** Customer `publicToken` values are 32 random bytes stored only as SHA-256 `publicTokenHash` in MongoDB and passed via `X-Ticket-Token` (never in URL paths). Join codes travel in URL fragments (`#c=`) so they stay out of server logs and `Referer` headers.
- **Rate Limits:** Layered IP, per-slug, per-phone, per-email, and Socket.io connection/room-join rate limits, plus strict Zod body validation (`10kb` JSON limit).
- **No PII Over Sockets:** `customerPhone` and `publicTokenHash` are never emitted to any Socket.io room (`staff`, `public`, or `ticket`) or returned on public REST endpoints.

## Run Locally

### 1. Backend (`server/`)

```bash
cd server
npm install
cp .env.example .env
npm run dev
```

Required `server/.env` variables (see `server/.env.example`, no real secrets committed):

- `PORT` (default `5000`)
- `CORS_ORIGIN` (`http://localhost:5173` locally)
- `MONGODB_URI` (MongoDB connection string)
- `MONGODB_TEST_URI` (Atlas test database URI ending in `_test` for integration tests)
- `JWT_SECRET` (random string, at least 32 characters)
- `TRUST_PROXY_HOPS` (`0` locally; `1` behind one reverse proxy)

> **Index note:** After schema index changes on an existing database, run `node scripts/sync-indexes.js` from `server/`.

### 2. Frontend (`client/`)

```bash
cd client
npm install
cp .env.example .env
npm run dev
```

Required `client/.env` variable:

- `VITE_API_URL` (`http://127.0.0.1:5000` locally)

## Tests

The repository includes **86 automated tests** (46 backend unit + MongoDB Atlas integration tests and 40 frontend unit/store tests).

```bash
# Backend (unit + Atlas _test integration suites, sequential)
cd server && npm test

# Frontend (Vitest + production bundle check)
cd client && npm test && npm run build
```

## Known Limitations

- **Waiting cap soft overshoot:** The 200-waiting-ticket cap checks `countDocuments` before incrementing `Counter` to avoid burning token numbers on rejected joins, so concurrent requests at 199 waiting can briefly overshoot 200.
- **Token number gaps:** `Counter.$inc` is atomic and never rolled back; rejected writes, cancellations, or no-shows leave gaps in `tokenNumber`.
- **Local midnight rollover:** `dateKey` flips at `00:00` in `Business.timezone`; tickets still `waiting` or `serving` past midnight are cancelled on the first post-midnight request.
- **Per-slug rate limit exhaustion:** The per-slug public join limiter counts all attempts (including bad `joinCode` guesses), so repeated invalid attempts against one slug can briefly rate-limit that slug.
- **Socket disconnect on business deactivation:** Deactivating a staff user disconnects `user:<userId>` sockets immediately, while business-level deactivation has no dedicated endpoint yet.

## Deployment

### Database (MongoDB Atlas)

- Provision a MongoDB Atlas cluster, create a database user, allow network access for your Railway service, and copy the connection string into `MONGODB_URI`.

### Backend (Railway)

Deploy `server/` directly or via `server/Dockerfile` (`node:22-alpine`, non-root `node` user, `GET /health` returns `200` `{ "ok": true }`):

- **Root Directory:** `server`
- **Start Command:** `npm start` (`node src/server.js`, listens on `0.0.0.0` and `process.env.PORT`)
- **Environment Variables:**
  - `NODE_ENV=production`
  - `MONGODB_URI=<atlas-connection-string>`
  - `JWT_SECRET=<random-32+-char-secret>`
  - `CORS_ORIGIN=<https://your-app.vercel.app>`
  - `TRUST_PROXY_HOPS=1`

### Frontend (Vercel)

- **Root Directory:** `client`
- **Build Command:** `npm run build` (`Output Directory: dist`)
- **SPA Routing:** Configured in `client/vercel.json` so `/join/:slug`, `/t/:slug`, `/dashboard`, `/settings`, and `/print-qr` work on refresh.
- **Environment Variable:** `VITE_API_URL=<https://your-railway-service.up.railway.app>`
