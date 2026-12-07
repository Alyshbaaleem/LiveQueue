import { Router } from 'express';
import { z } from 'zod';
import { rotateJoinCode, updatePublicJoin } from '../controllers/business.controller.js';
import { protect } from '../middleware/protect.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate } from '../middleware/validate.js';

const publicJoinBodySchema = z.strictObject({
  enabled: z.boolean()
});

export const businessRouter = Router();

businessRouter.use(protect, requireRole('owner'));

businessRouter.post('/join-code/rotate', rotateJoinCode);
businessRouter.patch('/public-join', validate({ body: publicJoinBodySchema }), updatePublicJoin);
