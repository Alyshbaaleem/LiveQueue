import { Business } from '../models/Business.js';
import { Ticket } from '../models/Ticket.js';
import { AppError } from '../utils/AppError.js';
import { compareJoinCode } from '../utils/joinCode.js';
import { generatePublicToken, hashPublicToken } from '../utils/publicToken.js';
import {
  createTicketInQueue,
  ensureDailyRollover,
  getEstimatedWaitMinutes,
  getPositionAhead
} from './queue.service.js';

/**
 * Resolves an active Business by slug, optionally selecting joinCode.
 */
export async function resolveActiveBusinessBySlug(slug, { includeJoinCode = false } = {}) {
  const normalizedSlug = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (!normalizedSlug) {
    throw new AppError(404, 'NOT_FOUND', 'Business not found');
  }

  const query = Business.findOne({ slug: normalizedSlug, isActive: true });
  if (includeJoinCode) {
    query.select('+joinCode');
  }

  const business = await query;
  if (!business) {
    throw new AppError(404, 'NOT_FOUND', 'Business not found');
  }

  return business;
}

/**
 * Returns anonymized public queue snapshot (no names, phones, joinCode, or hashes).
 */
export async function getPublicQueueSnapshot({ slug }) {
  const business = await resolveActiveBusinessBySlug(slug);
  const dateKey = await ensureDailyRollover(business);

  const [servingDocs, waitingCount, nextWaitingDocs] = await Promise.all([
    Ticket.find({ businessId: business._id, dateKey, status: 'serving' })
      .sort({ calledAt: 1, tokenNumber: 1 })
      .select('tokenNumber status calledAt -_id')
      .lean(),
    Ticket.countDocuments({ businessId: business._id, dateKey, status: 'waiting' }),
    Ticket.find({ businessId: business._id, dateKey, status: 'waiting' })
      .sort({ tokenNumber: 1 })
      .limit(5)
      .select('tokenNumber -_id')
      .lean()
  ]);

  return {
    business: {
      name: business.name,
      slug: business.slug,
      type: business.type
    },
    dateKey,
    serving: servingDocs.map((doc) => ({
      tokenNumber: doc.tokenNumber,
      status: doc.status,
      calledAt: doc.calledAt ?? null
    })),
    waitingCount,
    nextTokens: nextWaitingDocs.map((doc) => doc.tokenNumber)
  };
}

/**
 * Joins a public queue using a constant-time joinCode check and returns a one-time publicToken.
 */
export async function joinPublicQueue({ business, joinCode, customerName, customerPhone }) {
  if (!compareJoinCode(joinCode, business.joinCode)) {
    throw new AppError(403, 'FORBIDDEN', 'Invalid join code');
  }

  const rawPublicToken = generatePublicToken();
  const publicTokenHash = hashPublicToken(rawPublicToken);

  const ticket = await createTicketInQueue({
    business,
    customerName,
    customerPhone,
    source: 'public',
    publicTokenHash
  });

  const positionAhead = await getPositionAhead({
    businessId: business._id,
    dateKey: ticket.dateKey,
    ticket
  });
  const estimatedWaitMinutes = getEstimatedWaitMinutes({
    positionAhead,
    avgServiceMinutes: business.avgServiceMinutes
  });

  return {
    ticket: {
      tokenNumber: ticket.tokenNumber,
      dateKey: ticket.dateKey,
      status: ticket.status,
      positionAhead,
      estimatedWaitMinutes,
      publicToken: rawPublicToken
    }
  };
}

/**
 * Looks up a customer's own ticket using X-Ticket-Token scoped by the resolved Business._id.
 */
export async function getPublicTicketByToken({ slug, rawToken }) {
  const business = await resolveActiveBusinessBySlug(slug);
  await ensureDailyRollover(business);

  const publicTokenHash = hashPublicToken(rawToken);
  const ticket = await Ticket.findOne({
    businessId: business._id,
    publicTokenHash
  });

  if (!ticket) {
    throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
  }

  const positionAhead = await getPositionAhead({
    businessId: business._id,
    dateKey: ticket.dateKey,
    ticket
  });
  const estimatedWaitMinutes = getEstimatedWaitMinutes({
    positionAhead,
    avgServiceMinutes: business.avgServiceMinutes
  });

  return {
    ticket: {
      tokenNumber: ticket.tokenNumber,
      dateKey: ticket.dateKey,
      status: ticket.status,
      positionAhead,
      estimatedWaitMinutes,
      calledAt: ticket.calledAt ?? null,
      createdAt: ticket.createdAt
    }
  };
}
