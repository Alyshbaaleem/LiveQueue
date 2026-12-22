import { Router } from 'express';
import { z } from 'zod';
import { login, me, register } from '../controllers/auth.controller.js';
import { protect } from '../middleware/protect.js';
import { authIpLimiter, loginEmailLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { isValidTimeZone } from '../utils/dateKey.js';

const passwordSchema = z
  .string()
  .min(8, { error: 'Password must be at least 8 characters' })
  .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
    error: 'Password must be at most 72 bytes'
  });

const registerBodySchema = z.strictObject({
  businessName: z.string().trim().min(1).max(100),
  businessType: z.enum(['clinic', 'salon']),
  timezone: z
    .string()
    .trim()
    .refine(isValidTimeZone, { error: 'Invalid IANA timezone' })
    .default('Asia/Karachi'),
  avgServiceMinutes: z.number().int().min(1).max(240).default(10),
  ownerName: z.string().trim().min(1).max(80),
  email: z.email().trim().toLowerCase(),
  password: passwordSchema
});

const loginBodySchema = z.strictObject({
  email: z.email().trim().toLowerCase(),
  password: z
    .string()
    .min(1)
    .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
      error: 'Password must be at most 72 bytes'
    })
});

export const authRouter = Router();

authRouter.post('/register', authIpLimiter, validate({ body: registerBodySchema }), register);
authRouter.post('/login', authIpLimiter, loginEmailLimiter, validate({ body: loginBodySchema }), login);
authRouter.get('/me', protect, me);
