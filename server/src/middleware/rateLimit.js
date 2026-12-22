import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { normalizePhone } from '../utils/phone.js';

const rateLimitHandler = (_req, res) => {
  res.status(429).json({
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests, please try again later',
      details: []
    }
  });
};

export const authIpLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_AUTH_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  handler: rateLimitHandler
});

export const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return email || ipKeyGenerator(req.ip);
  },
  handler: rateLimitHandler
});

// Generous per-IP limit (mobile carriers share NAT IPs)
export const publicJoinIpLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: Math.max(100, env.RATE_LIMIT_PUBLIC_JOIN_MAX * 10),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  handler: rateLimitHandler
});

// Stricter per-slug limit to protect an individual business queue
export const publicJoinSlugLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: Math.max(30, env.RATE_LIMIT_PUBLIC_JOIN_MAX * 3),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const slug = typeof req.params?.slug === 'string' ? req.params.slug.toLowerCase() : 'unknown';
    return `slug:${slug}`;
  },
  handler: rateLimitHandler
});

export const publicJoinPhoneLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => !normalizePhone(req.body?.customerPhone),
  keyGenerator: (req) => {
    const slug = typeof req.params?.slug === 'string' ? req.params.slug.toLowerCase() : 'unknown';
    const phone = normalizePhone(req.body?.customerPhone) || 'invalid';
    return `${slug}:${phone}`;
  },
  handler: rateLimitHandler
});

// Separate limiter for public queue snapshot and X-Ticket-Token lookup
export const publicLookupLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: Math.max(60, env.RATE_LIMIT_PUBLIC_JOIN_MAX * 6),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const slug = typeof req.params?.slug === 'string' ? req.params.slug.toLowerCase() : 'unknown';
    return `${ipKeyGenerator(req.ip)}:${slug}`;
  },
  handler: rateLimitHandler
});
