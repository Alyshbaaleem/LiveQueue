import { Router } from 'express';
import { z } from 'zod';
import {
  getTickets,
  patchTicketStatus,
  postCallNext,
  postTicket
} from '../controllers/queue.controller.js';
import { protect } from '../middleware/protect.js';
import { validate } from '../middleware/validate.js';

const listTicketsQuerySchema = z.strictObject({
  status: z.enum(['waiting', 'serving', 'completed', 'cancelled', 'no_show']).optional(),
  dateKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'dateKey must be YYYY-MM-DD' })
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50)
});

const createTicketBodySchema = z.strictObject({
  customerName: z.string().trim().min(1).max(80),
  customerPhone: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{6,14}$/, { error: 'Invalid phone number' })
    .optional()
});

const transitionStatusBodySchema = z.strictObject({
  status: z.enum(['waiting', 'serving', 'completed', 'cancelled', 'no_show'])
});

export const queueRouter = Router();

queueRouter.use(protect);

queueRouter.get('/tickets', validate({ query: listTicketsQuerySchema }), getTickets);
queueRouter.post('/tickets', validate({ body: createTicketBodySchema }), postTicket);
queueRouter.post('/call-next', postCallNext);
queueRouter.patch(
  '/tickets/:ticketId/status',
  validate({ body: transitionStatusBodySchema }),
  patchTicketStatus
);
