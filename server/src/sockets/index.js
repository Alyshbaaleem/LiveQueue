import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { z } from 'zod';
import { env } from '../config/env.js';
import { Business } from '../models/Business.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
import { resolveActiveBusinessBySlug } from '../services/public.service.js';
import { getEstimatedWaitMinutes, getPositionAhead } from '../services/queue.service.js';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { hashPublicToken } from '../utils/publicToken.js';
import { setSocketServer } from './emitter.js';

const MAX_PUBLIC_ROOMS_PER_SOCKET = 3;
const JOIN_EVENT_WINDOW_MS = 60_000;
const JOIN_EVENT_MAX_PER_SOCKET = 10;
const MAX_TIMEOUT_MS = 2_147_483_647;

const joinPublicPayloadSchema = z.strictObject({
  slug: z.string().trim().min(1).max(100)
});

const joinTicketPayloadSchema = z.strictObject({
  slug: z.string().trim().min(1).max(100),
  publicToken: z.string().trim().min(1).max(256)
});

function formatAckError(err) {
  if (err instanceof AppError) {
    return {
      error: {
        code: err.code,
        message: err.message,
        details: err.details
      }
    };
  }
  return {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      details: []
    }
  };
}

function formatZodAckError(zodError) {
  const flattened = z.flattenError(zodError);
  const details = [];
  for (const [field, messages] of Object.entries(flattened.fieldErrors)) {
    for (const message of messages || []) {
      details.push({ field, message });
    }
  }
  for (const message of flattened.formErrors) {
    details.push({ field: 'payload', message });
  }
  return {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details
    }
  };
}

export function getSocketClientIp(socket, trustProxyHops = env.TRUST_PROXY_HOPS) {
  const fallback = socket.handshake.address || 'unknown';
  if (!trustProxyHops || trustProxyHops <= 0) {
    return fallback;
  }

  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (typeof forwarded !== 'string' || !forwarded.trim()) {
    return fallback;
  }

  const parts = forwarded
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length < trustProxyHops) {
    return fallback;
  }

  return parts[parts.length - trustProxyHops];
}

export function createConnectionRateLimiter(
  maxConnections,
  windowMs,
  { trustProxyHops = env.TRUST_PROXY_HOPS, pruneIntervalMs = windowMs } = {}
) {
  const hitsByIp = new Map();

  function pruneExpired(now = Date.now()) {
    for (const [key, record] of hitsByIp.entries()) {
      if (record.resetAt <= now) {
        hitsByIp.delete(key);
      }
    }
  }

  const timer = setInterval(() => pruneExpired(Date.now()), pruneIntervalMs);
  timer.unref?.();

  const middleware = (socket, next) => {
    const now = Date.now();
    pruneExpired(now);

    const ip = getSocketClientIp(socket, trustProxyHops);
    const existing = hitsByIp.get(ip);

    if (!existing || existing.resetAt <= now) {
      hitsByIp.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > maxConnections) {
      return next(new Error('RATE_LIMITED'));
    }

    return next();
  };

  middleware.hitsByIp = hitsByIp;
  middleware.stop = () => clearInterval(timer);

  return middleware;
}

async function authenticateSocketHandshake(socket, next) {
  const auth = socket.handshake.auth;
  const hasToken =
    auth !== null &&
    typeof auth === 'object' &&
    Object.prototype.hasOwnProperty.call(auth, 'token') &&
    auth.token !== undefined &&
    auth.token !== null;

  if (!hasToken) {
    socket.data.user = null;
    return next();
  }

  if (typeof auth.token !== 'string' || !auth.token.trim()) {
    return next(new Error('UNAUTHORIZED'));
  }

  let decoded;
  try {
    decoded = verifyAccessToken(auth.token.trim());
  } catch {
    return next(new Error('UNAUTHORIZED'));
  }

  if (
    !decoded?.sub ||
    !decoded?.businessId ||
    !mongoose.isValidObjectId(decoded.sub) ||
    !mongoose.isValidObjectId(decoded.businessId)
  ) {
    return next(new Error('UNAUTHORIZED'));
  }

  try {
    const [user, business] = await Promise.all([
      User.findById(decoded.sub),
      Business.findById(decoded.businessId)
    ]);

    if (!user || !business || !user.businessId.equals(business._id)) {
      return next(new Error('UNAUTHORIZED'));
    }

    if (!user.isActive || !business.isActive) {
      return next(new Error('UNAUTHORIZED'));
    }

    socket.data.user = {
      id: String(user._id),
      businessId: String(business._id),
      role: user.role
    };
    socket.data.tokenExp = decoded.exp;

    return next();
  } catch {
    return next(new Error('UNAUTHORIZED'));
  }
}

function consumeJoinAttempt(joinTimestamps) {
  const now = Date.now();
  while (joinTimestamps.length > 0 && joinTimestamps[0] <= now - JOIN_EVENT_WINDOW_MS) {
    joinTimestamps.shift();
  }
  if (joinTimestamps.length >= JOIN_EVENT_MAX_PER_SOCKET) {
    return false;
  }
  joinTimestamps.push(now);
  return true;
}

/**
 * Attaches Socket.io v4 to the HTTP server and registers it on Express and emitter.js.
 */
export function initSocketServer(httpServer, app, options = {}) {
  const maxConnections = options.connectionRateLimitMax ?? env.RATE_LIMIT_SOCKET_MAX;
  const windowMs = options.connectionRateLimitWindowMs ?? env.RATE_LIMIT_WINDOW_MS;
  const trustProxyHops = options.trustProxyHops ?? env.TRUST_PROXY_HOPS;

  const allowedOriginSet = new Set(
    env.allowedOrigins
      .map((origin) => {
        try {
          return new URL(origin).origin;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
  );

  const io = new Server(httpServer, {
    cors: {
      origin: env.allowedOrigins,
      credentials: true
    },
    allowRequest: (req, callback) => {
      const originHeader = req.headers.origin;
      if (originHeader === undefined) {
        return callback(null, true);
      }
      try {
        const normalized = new URL(originHeader).origin;
        if (allowedOriginSet.has(normalized)) {
          return callback(null, true);
        }
        return callback('Origin not allowed', false);
      } catch {
        return callback('Origin not allowed', false);
      }
    },
    maxHttpBufferSize: 10 * 1024
  });

  if (app) {
    app.set('io', io);
  }
  setSocketServer(io);

  const connLimiter = createConnectionRateLimiter(maxConnections, windowMs, { trustProxyHops });
  io.use(connLimiter);
  io.use(authenticateSocketHandshake);
  httpServer.on('close', () => connLimiter.stop());

  io.on('connection', (socket) => {
    if (socket.data.user) {
      socket.join(`staff:${socket.data.user.businessId}`);
      socket.join(`user:${socket.data.user.id}`);

      if (typeof socket.data.tokenExp === 'number') {
        const msRemaining = socket.data.tokenExp * 1000 - Date.now();
        if (msRemaining <= 0) {
          socket.disconnect(true);
          return;
        }
        const timer = setTimeout(() => {
          socket.disconnect(true);
        }, Math.min(msRemaining, MAX_TIMEOUT_MS));
        timer.unref?.();
        socket.on('disconnect', () => clearTimeout(timer));
      }
      return;
    }

    const joinedRooms = new Set();
    const joinTimestamps = [];

    socket.on('queue:join_public', async (payload, ack) => {
      const sendAck = typeof ack === 'function' ? ack : () => {};

      if (!consumeJoinAttempt(joinTimestamps)) {
        return sendAck({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many join requests, please slow down',
            details: []
          }
        });
      }

      const parsed = joinPublicPayloadSchema.safeParse(payload ?? {});
      if (!parsed.success) {
        return sendAck(formatZodAckError(parsed.error));
      }

      try {
        const business = await resolveActiveBusinessBySlug(parsed.data.slug);
        const room = `public:${String(business._id)}`;

        if (!joinedRooms.has(room) && joinedRooms.size >= MAX_PUBLIC_ROOMS_PER_SOCKET) {
          return sendAck({
            error: {
              code: 'FORBIDDEN',
              message: 'Room join limit exceeded (max 3 rooms)',
              details: []
            }
          });
        }

        await socket.join(room);
        joinedRooms.add(room);
        return sendAck({ ok: true });
      } catch (err) {
        return sendAck(formatAckError(err));
      }
    });

    socket.on('ticket:join', async (payload, ack) => {
      const sendAck = typeof ack === 'function' ? ack : () => {};

      if (!consumeJoinAttempt(joinTimestamps)) {
        return sendAck({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many join requests, please slow down',
            details: []
          }
        });
      }

      const parsed = joinTicketPayloadSchema.safeParse(payload ?? {});
      if (!parsed.success) {
        return sendAck(formatZodAckError(parsed.error));
      }

      try {
        const business = await resolveActiveBusinessBySlug(parsed.data.slug);
        const publicTokenHash = hashPublicToken(parsed.data.publicToken);

        const ticket = await Ticket.findOne({
          businessId: business._id,
          publicTokenHash
        });

        if (!ticket) {
          return sendAck({
            error: {
              code: 'NOT_FOUND',
              message: 'Ticket not found',
              details: []
            }
          });
        }

        const room = `ticket:${String(ticket._id)}`;
        if (!joinedRooms.has(room) && joinedRooms.size >= MAX_PUBLIC_ROOMS_PER_SOCKET) {
          return sendAck({
            error: {
              code: 'FORBIDDEN',
              message: 'Room join limit exceeded (max 3 rooms)',
              details: []
            }
          });
        }

        await socket.join(room);
        joinedRooms.add(room);

        const positionAhead = await getPositionAhead({
          businessId: business._id,
          dateKey: ticket.dateKey,
          ticket
        });
        const estimatedWaitMinutes = getEstimatedWaitMinutes({
          positionAhead,
          avgServiceMinutes: business.avgServiceMinutes
        });

        return sendAck({
          ok: true,
          ticket: {
            dateKey: ticket.dateKey,
            tokenNumber: ticket.tokenNumber,
            status: ticket.status,
            positionAhead,
            estimatedWaitMinutes,
            calledAt: ticket.calledAt ?? null
          }
        });
      } catch (err) {
        return sendAck(formatAckError(err));
      }
    });
  });

  return io;
}
