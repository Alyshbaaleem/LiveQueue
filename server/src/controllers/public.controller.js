import {
  getPublicQueueSnapshot,
  getPublicTicketByToken,
  joinPublicQueue,
  resolveActiveBusinessBySlug
} from '../services/public.service.js';
import { AppError } from '../utils/AppError.js';

export async function requirePublicJoinBusiness(req, _res, next) {
  const business = await resolveActiveBusinessBySlug(req.params.slug, { includeJoinCode: true });
  if (!business.publicJoinEnabled) {
    throw new AppError(403, 'FORBIDDEN', 'Public join is disabled for this business');
  }
  req.publicBusiness = business;
  next();
}

export async function getPublicQueue(req, res) {
  const result = await getPublicQueueSnapshot({ slug: req.params.slug });
  res.status(200).json(result);
}

export async function postPublicTicket(req, res) {
  const result = await joinPublicQueue({
    business: req.publicBusiness,
    joinCode: req.body.joinCode,
    customerName: req.body.customerName,
    customerPhone: req.body.customerPhone
  });
  res.status(201).json(result);
}

export async function getPublicTicket(req, res) {
  const rawToken = req.get('x-ticket-token')?.trim();
  if (!rawToken) {
    throw new AppError(401, 'UNAUTHORIZED', 'Ticket token is required');
  }

  const result = await getPublicTicketByToken({
    slug: req.params.slug,
    rawToken
  });
  res.status(200).json(result);
}
