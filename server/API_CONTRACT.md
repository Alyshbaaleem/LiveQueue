# QueueFlow Backend API & Real-Time Contract (Phase 0)

MVP Scope: `auth`, `staff queue actions`, `public join`, `real-time` (single queue per business).

---

## 1. Non-Negotiable Architecture Rules

### 1.1 Multi-Tenancy Isolation & Explicit Exceptions
- **Authenticated routes & staff sockets:** `businessId` MUST come strictly from the verified JWT (`req.user.businessId` / `socket.data.user.businessId`), NEVER from `req.body`, `req.params`, `req.query`, or client socket payloads.
- **Tenant-scoped queries:** Every read/write on `User`, `Ticket`, and `Counter` MUST include `businessId` in the query filter.
- **Explicit exceptions to the `businessId`-in-every-query rule:**
  1. `POST /api/auth/login`: Looks up `User` by globally unique `email`, then loads `Business` by `user.businessId`.
  2. Auth middleware (`protect`): Loads `User` by `decoded.userId` and `Business` by `decoded.businessId`, verifies `user.businessId.equals(decoded.businessId)` and both `user.isActive && business.isActive`, and rejects (`401`/`403`) if missing or inactive.
  3. Public endpoints & public/ticket sockets: Looks up `Business` by `{ slug, isActive: true }`; all subsequent `Ticket`/`Counter` queries use that server-resolved `business._id`.
- **Public join protection (`joinCode`):**
  - QR URLs carry the code in the URL fragment (`/join/:slug#c=CODE`) so it is not leaked in `Referer` headers or server access logs; the client submits `joinCode` in the `POST` body.
  - `POST /api/public/businesses/:slug/tickets` enforces: `Business.publicJoinEnabled === true` (`403 FORBIDDEN` when false), valid `joinCode` (timing-safe match, `403`), rate limits per IP (`max(100, RATE_LIMIT_PUBLIC_JOIN_MAX * 10)` per `RATE_LIMIT_WINDOW_MS`), per `:slug` (`max(30, RATE_LIMIT_PUBLIC_JOIN_MAX * 3)` per `RATE_LIMIT_WINDOW_MS`), and per phone (`5` per 15m), plus max `200` `"waiting"` tickets (`409 CONFLICT` when full).
  - Public lookup (`GET /queue`, `GET /ticket`) is rate-limited (`max(60, RATE_LIMIT_PUBLIC_JOIN_MAX * 6)` per `RATE_LIMIT_WINDOW_MS` per IP+slug).
  - Auth routes are rate-limited by IP (`RATE_LIMIT_AUTH_MAX` per `RATE_LIMIT_WINDOW_MS`), and `POST /api/auth/login` is additionally limited per normalized email (`10` per 15m).
  - **Duplicate prevention (not abuse control):** At most one active (`"waiting"` or `"serving"`) ticket per `customerPhone` per business per `dateKey` (`409 CONFLICT`) when `customerPhone` is present; `customerPhone` is required on public join and optional on staff walk-ins.
  - `joinCode` is returned ONLY to authenticated `owner` users (never to `staff` or public clients).
- **Per-ticket access (`publicToken`):** Generated via `crypto.randomBytes(32).toString('base64url')`, stored as SHA-256 `publicTokenHash`, and sent by clients in the `X-Ticket-Token` request header (or `ticket:join` socket payload)—never in the URL path.
- **No phone exposure publicly or via sockets:** `customerPhone` is required on public join (optional on staff walk-in), validated (accepts optional leading `+` + 7–15 digits starting with `[1-9]`; local `03xx` numbers rejected) and canonicalized to `+<digits>`, returned ONLY on authenticated staff REST endpoints, and NEVER returned on public endpoints or emitted on any Socket.io room (`staff`, `public`, or `ticket`).

### 1.2 Atomic Token Numbers, State Transitions & Daily Reset
- **Counter `$inc`:** Token numbers MUST use atomic `Counter.findOneAndUpdate({ businessId, dateKey }, { $inc: { seq: 1 } }, { new: true, upsert: true })`, retrying once on duplicate-key `11000`. Never `countDocuments() + 1`.
- **`dateKey` & atomic lazy rollover:** `dateKey` (`YYYY-MM-DD`) uses `Business.timezone` (default `Asia/Karachi`, validated IANA timezone). On the first queue/public request of a new `dateKey`, run the idempotent `Ticket.updateMany` (cancelling tickets with `dateKey < currentDateKey` and `status` in `['waiting', 'serving']`) FIRST, and only after it succeeds conditionally advance `Business.lastRolloverDateKey` (when `null` or `< currentDateKey`). Two concurrent requests at rollover may both run `updateMany`, which is idempotent and crash-safe.
  - **Known limitation (late-night salons/clinics):** Because `dateKey` flips at `00:00` in `Business.timezone`, open tickets still `'waiting'`/`'serving'` past midnight are cancelled on the first post-midnight request. A configurable cutoff hour is out of MVP scope.
- **Token gaps acceptable:** Gaps in `tokenNumber` (e.g., if `Counter.$inc` succeeds before a rejected write, or after cancellations/no-shows) are expected and acceptable.
- **Conditional atomic state transitions:** All status changes (`call-next`, `PATCH /api/queue/tickets/:ticketId/status`, lazy cancel) MUST use `findOneAndUpdate` including the expected current `status` in the filter; if nothing matches an existing ticket in that business, return `409 CONFLICT`.

### 1.3 Registration Atomicity (No Transactions)
- `POST /api/auth/register` checks duplicate `email` first, creates `Business`, then creates `owner` `User`. If `User` creation fails, it runs `Business.deleteOne({ _id: business._id })` as a compensating delete.

### 1.4 Queue Estimates & Near-Turn Alerts
- `positionAhead` (for `'waiting'` tickets): count of `'waiting'` tickets for `(businessId, dateKey)` with `tokenNumber < ticket.tokenNumber` (`0` when `'serving'`, `null` when terminal).
- `estimatedWaitMinutes`: `positionAhead === null ? null : positionAhead * business.avgServiceMinutes`.
- After every queue state change, query all `'waiting'` tickets for `(businessId, dateKey)` sorted by `tokenNumber: 1` once, emit `ticket:updated` with fresh `positionAhead` and `estimatedWaitMinutes` to each `ticket:<id>` room, and for any ticket with `positionAhead <= 2` and `nearNotifiedAt: null`, atomically set `nearNotifiedAt` (`status: 'waiting', nearNotifiedAt: null`) and emit `ticket:near` once.

---

## 2. Standard Error Format

```json
{
  "error": {
    "code": "STRING_ERROR_CODE",
    "message": "Human-readable explanation",
    "details": []
  }
}
```

Codes: `VALIDATION_ERROR` (`400`), `UNAUTHORIZED` (`401`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `CONFLICT` (`409`), `RATE_LIMITED` (`429`), `INTERNAL_ERROR` (`500`).

---

## 3. REST Endpoints (`/api`)

### Auth & Tenant Setup

#### `POST /api/auth/register`
- **Auth:** None (rate-limited by IP)
- **Body:** `{ businessName, businessType ("clinic"|"salon"), timezone? ("Asia/Karachi", valid IANA), avgServiceMinutes? (10), ownerName, email, password (8 chars min, <=72 UTF-8 bytes) }`
- **Response (`201`):** `{ token (JWT, 12h), user: { id, name, email, role: "owner", businessId }, business: { id, name, slug, type, timezone, avgServiceMinutes, publicJoinEnabled, joinCode } }`
- **Errors:** `400`, `409`, `429`, `500`

#### `POST /api/auth/login`
- **Auth:** None (rate-limited per IP AND per normalized `email`)
- **Body:** `{ email, password (<=72 UTF-8 bytes) }`
- **Response (`200`):** Same shape as `/register`, except `business.joinCode` is included ONLY when `user.role === "owner"`.
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED` (generic `"Invalid email or password"` for missing user, wrong password, or inactive user/business), `429`, `500`

#### `GET /api/auth/me`
- **Auth:** Bearer JWT (`owner` | `staff`; active user & business verified)
- **Response (`200`):** `{ user, business }` (`business.joinCode` included ONLY when `user.role === "owner"`)
- **Errors:** `401`, `403`, `500`

#### `GET /api/staff`
Lists all staff/users belonging to `req.user.businessId` (never returns `passwordHash`).
- **Auth:** Bearer JWT (`owner` only)
- **Response (`200`):** `{ staff: [{ id, name, email, role, isActive, businessId, createdAt }] }`
- **Errors:** `401`, `403`, `500`

#### `POST /api/staff`
- **Auth:** Bearer JWT (`owner` only)
- **Body:** `{ name, email, password (8 chars min, <=72 UTF-8 bytes) }`
- **Response (`201`):** `{ user: { id, name, email, role: "staff", isActive, businessId } }`
- **Errors:** `400`, `401`, `403`, `409`, `500`

#### `PATCH /api/staff/:id`
Sets `isActive` on a staff user scoped to `{ _id: id, businessId: req.user.businessId }`. Cannot deactivate self/owner (`409`). When `isActive` is set to `false`, disconnects all active Socket.io connections in `user:<id>`.
- **Auth:** Bearer JWT (`owner` only)
- **Body:** `{ isActive: boolean }`
- **Response (`200`):** `{ user: { id, name, email, role, isActive, businessId } }`
- **Errors:** `400`, `401`, `403`, `404`, `409`, `500`

#### `POST /api/business/join-code/rotate`
- **Auth:** Bearer JWT (`owner` only)
- **Response (`200`):** `{ joinCode }`
- **Errors:** `401`, `403`, `404`, `500`

#### `PATCH /api/business/public-join`
Enables or disables public walk-in joins for `req.user.businessId`.
- **Auth:** Bearer JWT (`owner` only)
- **Body:** `{ enabled: boolean }`
- **Response (`200`):** `{ publicJoinEnabled: boolean }`
- **Errors:** `400`, `401`, `403`, `404`, `500`

---

### Staff Queue Actions (Bearer JWT, `businessId` from JWT)

#### `GET /api/queue/tickets`
- **Query:** `status?`, `dateKey?` (`YYYY-MM-DD`, defaults to business today), `page?` (`1`), `limit?` (`50`, max `200`)
- **Response (`200`):** `{ dateKey, page, limit, total, tickets: [{ id, tokenNumber, customerName, customerPhone, source, status, servedBy, calledAt, completedAt, cancelledAt, nearNotifiedAt, createdAt }] }`
- **Errors:** `400`, `401`, `403`, `500`

#### `POST /api/queue/tickets`
Staff adds walk-in (`source: "staff"`). Enforces lazy day-reset, max `200` waiting (`409`), and one active ticket per canonical phone per `dateKey` (`409` if `customerPhone` provided and active on `dateKey`). `customerPhone` is canonicalized to `+<digits>` (`923001112233` -> `+923001112233`); local `03xx` numbers are rejected (`400`).
- **Body:** `{ customerName, customerPhone? }`
- **Response (`201`):** `{ ticket }`
- **Sockets:** `ticket:created` -> `staff:<businessId>` (no phone) & `public:<businessId>`; wait-estimate fan-out -> `ticket:<id>`
- **Errors:** `400`, `401`, `403`, `409`, `500`

#### `POST /api/queue/call-next`
Atomically updates lowest-`tokenNumber` ticket matching `{ businessId, dateKey, status: 'waiting' }` to `'serving'`.
- **Response (`200`):** `{ ticket }`
- **Sockets:** `ticket:updated` -> `staff:<businessId>`, `public:<businessId>`, called `ticket:<id>`, plus waiting `ticket:<id>` fan-out & `ticket:near`
- **Errors:** `401`, `403`, `404` (none waiting), `500`

#### `PATCH /api/queue/tickets/:ticketId/status`
Conditional atomic `findOneAndUpdate` matching `{ _id: ticketId, businessId, status: expectedCurrentStatus }`.
- **Allowed transitions:** `waiting -> serving | cancelled`; `serving -> completed | no_show` (no `serving -> waiting`; skip = `no_show`).
- **Body:** `{ status }`
- **Response (`200`):** `{ ticket }`
- **Sockets:** `ticket:updated` -> `staff:<businessId>`, `public:<businessId>`, target `ticket:<id>`, plus waiting `ticket:<id>` fan-out & `ticket:near`
- **Errors:** `400`, `401`, `403`, `404`, `409` (invalid transition / concurrent state change), `500`

---

### Public Join & Live Tracking (No JWT; `:slug` -> active `Business._id`)

#### `GET /api/public/businesses/:slug/queue`
- **Auth:** None (rate-limited)
- **Response (`200`):** `{ business: { name, slug, type }, dateKey, serving: [{ tokenNumber, status, calledAt }], waitingCount, nextTokens: [13, 14, 15, 16, 17] }` (up to 5 waiting token numbers; no names/phones)
- **Errors:** `404`, `429`, `500`

#### `POST /api/public/businesses/:slug/tickets`
- **Auth:** None (`joinCode` required; rate-limited per IP, per `:slug`, and per canonical `+<digits>` phone)
- **Body:** `{ joinCode, customerName, customerPhone }` (`customerPhone` required, canonicalized to `+<digits>`; local `03xx` rejected)
- **Checks:** Valid `joinCode` (`403`), `< 200` waiting today (`409`), no active ticket for same canonical `customerPhone` on `dateKey` (`409`). Generates `publicToken` (`crypto.randomBytes(32).toString('base64url')`).
- **Response (`201`):** `{ ticket: { tokenNumber, dateKey, status: "waiting", positionAhead, estimatedWaitMinutes, publicToken } }`
- **Sockets:** `ticket:created` -> `staff:<businessId>` (no phone) & `public:<businessId>`
- **Errors:** `400`, `403`, `404`, `409`, `429`, `500`

#### `GET /api/public/businesses/:slug/ticket`
- **Auth:** Required header `X-Ticket-Token: <publicToken>` (rate-limited)
- **Response (`200`):** `{ ticket: { tokenNumber, dateKey, status, positionAhead, estimatedWaitMinutes, calledAt, createdAt } }`
- **Errors:** `401` (missing `X-Ticket-Token`), `404`, `429`, `500`

---

## 4. Socket.io Real-Time Contract

- **Security:** Configured with explicit `CORS_ORIGIN` allowlist (`credentials: true`), `allowRequest` Origin validation on both polling and WebSocket upgrades (normalizing with `new URL(...).origin`, allowing absent `Origin` for non-browser clients), `maxHttpBufferSize: 10240` (10 KB), `TRUST_PROXY_HOPS`-aware per-IP connection rate limit (`RATE_LIMIT_SOCKET_MAX` per `RATE_LIMIT_WINDOW_MS`, with expired-entry pruning), and per-socket join rate limit (`10` joins per 60s, max `3` rooms per public socket). If `socket.handshake.auth.token` is provided and invalid/expired or user/business inactive, reject handshake with `Error('UNAUTHORIZED')` (never downgrade to public). Authenticated staff sockets auto-disconnect when their JWT expires.
- **Global rule:** `customerPhone` and `publicTokenHash` are NEVER emitted on any socket room. All inbound socket payloads are validated with `z.strictObject` (strings only).

### Rooms & Client -> Server Events
- **`staff:<businessId>` & `user:<userId>`:** Auto-joined on verified JWT connection (`businessId` and `userId` from verified user record). On staff deactivation (`PATCH /api/staff/:id` with `isActive: false`), all sockets in `user:<userId>` are disconnected immediately.
- **`public:<businessId>`:** Client emits `queue:join_public` `{ slug }` -> ack `{ ok: true }` or `{ error }`.
- **`ticket:<ticketId>`:** Client emits `ticket:join` `{ slug, publicToken }` -> server hashes `publicToken`, verifies `{ businessId, publicTokenHash }`, joins `ticket:<ticketId>`, acks `{ ok: true, ticket: { dateKey, tokenNumber, status, positionAhead, estimatedWaitMinutes, calledAt } }` or `{ error }`.

### Server -> Client Events
- **`staff:<businessId>`:**
  - `ticket:created`: `{ ticket: { id, dateKey, tokenNumber, customerName, source, status, createdAt } }`
  - `ticket:updated`: `{ ticket: { id, dateKey, tokenNumber, customerName, source, status, servedBy, calledAt, completedAt, cancelledAt, updatedAt }, serverTime }`
- **`public:<businessId>` (exact key set on `ticket` — no `serverTime`, no names, no phones):**
  - `ticket:created`: `{ ticket: { dateKey, tokenNumber, status } }`
  - `ticket:updated`: `{ ticket: { dateKey, tokenNumber, status } }`
- **`ticket:<ticketId>`:**
  - `ticket:updated`: `{ ticket: { dateKey, tokenNumber, status, positionAhead, estimatedWaitMinutes, calledAt, completedAt, cancelledAt }, serverTime }`
  - `ticket:near`: `{ ticket: { dateKey, tokenNumber, status, positionAhead, estimatedWaitMinutes } }` (emitted once when `positionAhead <= 2`)

---

## 5. Mongoose Schemas

### `Business`
- `_id`: `ObjectId`
- `name`: `String`, required, trim, maxLength `100`
- `slug`: `String`, required, unique, lowercase, trim, match `/^[a-z0-9-]+$/`
- `type`: `String`, required, enum `['clinic', 'salon']`
- `timezone`: `String`, required, default `'Asia/Karachi'` (validated IANA timezone)
- `avgServiceMinutes`: `Number`, required, default `10`, min `1`, max `240`
- `joinCode`: `String`, required, `select: false`
- `publicJoinEnabled`: `Boolean`, required, default `true`
- `lastRolloverDateKey`: `String`, default `null`
- `isActive`: `Boolean`, required, default `true`
- `createdAt`, `updatedAt`: `Date` (`timestamps: true`)

### `User`
- `_id`: `ObjectId`
- `businessId`: `ObjectId`, ref `'Business'`, required, index
- `name`: `String`, required, trim, maxLength `80`
- `email`: `String`, required, unique, lowercase, trim
- `passwordHash`: `String`, required, `select: false`
- `role`: `String`, required, enum `['owner', 'staff']`, default `'staff'`
- `isActive`: `Boolean`, required, default `true`
- `createdAt`, `updatedAt`: `Date` (`timestamps: true`)

### `Ticket`
- `_id`: `ObjectId`
- `businessId`: `ObjectId`, ref `'Business'`, required
- `dateKey`: `String`, required (`YYYY-MM-DD` in `Business.timezone`)
- `tokenNumber`: `Number`, required, min `1`
- `customerName`: `String`, required, trim, maxLength `80`
- `customerPhone`: `String`, trim, maxLength `25`, default `null`
- `source`: `String`, required, enum `['public', 'staff']`
- `status`: `String`, required, enum `['waiting', 'serving', 'completed', 'cancelled', 'no_show']`, default `'waiting'`
- `publicTokenHash`: `String`, `select: false` (no default `null`; omitted when absent)
- `servedBy`: `ObjectId`, ref `'User'`, default `null`
- `nearNotifiedAt`: `Date`, default `null`
- `calledAt`: `Date`, default `null`
- `completedAt`: `Date`, default `null`
- `cancelledAt`: `Date`, default `null`
- `createdAt`, `updatedAt`: `Date` (`timestamps: true`)
- **Indexes:**
  - `{ businessId: 1, dateKey: 1, tokenNumber: 1 }` (`unique: true`)
  - `{ businessId: 1, dateKey: 1, status: 1, tokenNumber: 1 }`
  - `{ publicTokenHash: 1 }` (`unique: true`, `partialFilterExpression: { publicTokenHash: { $type: 'string' } }`)
  - `{ businessId: 1, dateKey: 1, customerPhone: 1 }` (`unique: true`, `partialFilterExpression: { customerPhone: { $type: 'string' }, status: { $in: ['waiting', 'serving'] } }`, scoped per `dateKey`)

### `Counter`
- `_id`: `ObjectId`
- `businessId`: `ObjectId`, ref `'Business'`, required
- `dateKey`: `String`, required (`YYYY-MM-DD` in `Business.timezone`)
- `seq`: `Number`, required, default `0`, min `0`
- `createdAt`, `updatedAt`: `Date` (`timestamps: true`)
- **Indexes:**
  - `{ businessId: 1, dateKey: 1 }` (`unique: true`)
```