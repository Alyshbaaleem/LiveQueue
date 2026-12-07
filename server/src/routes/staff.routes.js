import { Router } from 'express';
import { z } from 'zod';
import { createStaff, listStaff, updateStaffStatus } from '../controllers/staff.controller.js';
import { protect } from '../middleware/protect.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';

const createStaffBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  email: z.email().trim().toLowerCase(),
  password: z
    .string()
    .min(8, { error: 'Password must be at least 8 characters' })
    .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
      error: 'Password must be at most 72 bytes'
    })
});

const updateStaffBodySchema = z.strictObject({
  isActive: z.boolean()
});

export const staffRouter = Router();

staffRouter.use(protect, requireRole('owner'));

staffRouter.get('/', listStaff);
staffRouter.post('/', validate({ body: createStaffBodySchema }), createStaff);
staffRouter.patch('/:id', validate({ body: updateStaffBodySchema }), updateStaffStatus);
