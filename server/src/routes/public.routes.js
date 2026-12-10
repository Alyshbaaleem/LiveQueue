import { Router } from 'express';
import { z } from 'zod';
import {
  getPublicQueue,
  getPublicTicket,
  postPublicTicket,
  requirePublicJoinBusiness
} from '../controllers/public.controller.js';
import {
  publicJoinIpLimiter,
  publicJoinPhoneLimiter,
  publicJoinSlugLimiter,
  publicLookupLimiter
} from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';

const joinPublicBodySchema = z.strictObject({
  joinCode: z.string().trim().min(1).max(32),
  customerName: z.string().trim().min(1).max(80),
  customerPhone: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{6,14}$/, { error: 'Invalid phone number' })
    .optional()
});

export const publicRouter = Router();

publicRouter.get('/businesses/:slug/queue', publicLookupLimiter, getPublicQueue);
publicRouter.post(
  '/businesses/:slug/tickets',
  publicJoinIpLimiter,
  publicJoinSlugLimiter,
  publicJoinPhoneLimiter,
  requirePublicJoinBusiness,
  validate({ body: joinPublicBodySchema }),
  postPublicTicket
);
publicRouter.get('/businesses/:slug/ticket', publicLookupLimiter, getPublicTicket);
