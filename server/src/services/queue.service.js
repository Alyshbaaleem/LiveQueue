import mongoose from 'mongoose';
import { Business } from '../models/Business.js';
import { Ticket } from '../models/Ticket.js';
import { emitQueueChanged, emitTicketCreated, emitTicketUpdated } from '../sockets/emitter.js';
import { AppError } from '../utils/AppError.js';
import { getDateKey } from '../utils/dateKey.js';
import { normalizePhone } from '../utils/phone.js';
import { getNextTokenNumber } from './counter.service.js';

const MAX_WAITING_TICKETS = 200;

const ALLOWED_FROM = {
  waiting: [],
  serving: ['waiting'],
  cancelled: ['waiting'],
  completed: ['serving'],
  no_show: ['serving']
};

export function formatStaffTicketDto(ticket) {
  return {
    id: String(ticket._id),
    dateKey: ticket.dateKey,
    tokenNumber: ticket.tokenNumber,
    customerName: ticket.customerName,
    customerPhone: ticket.customerPhone ?? null,
    source: ticket.source,
    status: ticket.status,
    servedBy: ticket.servedBy ? String(ticket.servedBy) : null,
    calledAt: ticket.calledAt ?? null,
    completedAt: ticket.completedAt ?? null,
    cancelledAt: ticket.cancelledAt ?? null,
    nearNotifiedAt: ticket.nearNotifiedAt ?? null,
    createdAt: ticket.createdAt
  };
}

/**
 * Computes positionAhead for a ticket per API_CONTRACT section 1.4.
 */
export async function getPositionAhead({ businessId, dateKey, ticket }) {
  if (ticket.status === 'waiting') {
    return Ticket.countDocuments({
      businessId,
      dateKey,
      status: 'waiting',
      tokenNumber: { $lt: ticket.tokenNumber }
    });
  }
  if (ticket.status === 'serving') {
    return 0;
  }
  return null;
}

/**
 * Computes estimatedWaitMinutes from positionAhead and business.avgServiceMinutes.
 */
export function getEstimatedWaitMinutes({ positionAhead, avgServiceMinutes }) {
  if (positionAhead === null || positionAhead === undefined) {
    return null;
  }
  return positionAhead * avgServiceMinutes;
}

/**
 * Atomically claims daily rollover once per business per local dateKey and cancels stale tickets.
 */
export async function ensureDailyRollover(business, now = new Date()) {
  const currentDateKey = getDateKey(business.timezone, now);

  if (business.lastRolloverDateKey === currentDateKey) {
    return currentDateKey;
  }

  await Ticket.updateMany(
    {
      businessId: business._id,
      dateKey: { $lt: currentDateKey },
      status: { $in: ['waiting', 'serving'] }
    },
    {
      $set: { status: 'cancelled', cancelledAt: now }
    }
  );

  await Business.findOneAndUpdate(
    {
      _id: business._id,
      $or: [
        { lastRolloverDateKey: null },
        { lastRolloverDateKey: { $lt: currentDateKey } }
      ]
    },
    { $set: { lastRolloverDateKey: currentDateKey } },
    { returnDocument: 'after' }
  );

  business.lastRolloverDateKey = currentDateKey;

  return currentDateKey;
}

/**
 * Lists paginated tickets for the authenticated staff member's business.
 */
export async function listTickets({ business, status, dateKey, page = 1, limit = 50 }) {
  const todayDateKey = await ensureDailyRollover(business);
  const targetDateKey = dateKey || todayDateKey;

  const filter = {
    businessId: business._id,
    dateKey: targetDateKey
  };
  if (status) {
    filter.status = status;
  }

  const skip = (page - 1) * limit;
  const [tickets, total] = await Promise.all([
    Ticket.find(filter).sort({ tokenNumber: 1 }).skip(skip).limit(limit).lean(),
    Ticket.countDocuments(filter)
  ]);

  return {
    dateKey: targetDateKey,
    page,
    limit,
    total,
    tickets: tickets.map(formatStaffTicketDto)
  };
}

/**
 * Shared ticket creation through Counter ($inc) and Ticket, used by both staff and public flows.
 */
export async function createTicketInQueue({
  business,
  customerName,
  customerPhone,
  source,
  publicTokenHash
}) {
  const dateKey = await ensureDailyRollover(business);

  const waitingCount = await Ticket.countDocuments({
    businessId: business._id,
    dateKey,
    status: 'waiting'
  });
  if (waitingCount >= MAX_WAITING_TICKETS) {
    throw new AppError(409, 'CONFLICT', 'Queue is full (max 200 waiting tickets)');
  }

  let canonicalPhone = null;
  if (customerPhone !== undefined && customerPhone !== null) {
    canonicalPhone = normalizePhone(customerPhone);
    if (!canonicalPhone) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid phone number');
    }

    const existingActive = await Ticket.findOne({
      businessId: business._id,
      dateKey,
      customerPhone: canonicalPhone,
      status: { $in: ['waiting', 'serving'] }
    }).lean();
    if (existingActive) {
      throw new AppError(409, 'CONFLICT', 'Phone number already has an active ticket');
    }
  }

  const tokenNumber = await getNextTokenNumber({ businessId: business._id, dateKey });

  const ticketDoc = {
    businessId: business._id,
    dateKey,
    tokenNumber,
    customerName,
    customerPhone: canonicalPhone,
    source,
    status: 'waiting'
  };
  if (publicTokenHash) {
    ticketDoc.publicTokenHash = publicTokenHash;
  }

  let ticket;
  try {
    ticket = await Ticket.create(ticketDoc);
  } catch (err) {
    if (err?.code === 11000 && err?.keyPattern?.customerPhone) {
      throw new AppError(409, 'CONFLICT', 'Phone number already has an active ticket');
    }
    throw err;
  }

  await emitTicketCreated({ businessId: business._id, ticket });
  await emitQueueChanged({
    businessId: business._id,
    dateKey,
    avgServiceMinutes: business.avgServiceMinutes
  });

  return ticket;
}

/**
 * Creates a staff walk-in ticket with waiting cap and one-active-ticket-per-phone enforcement.
 */
export async function createStaffTicket({ business, customerName, customerPhone }) {
  const ticket = await createTicketInQueue({
    business,
    customerName,
    customerPhone,
    source: 'staff'
  });

  return { ticket: formatStaffTicketDto(ticket) };
}

/**
 * Atomically promotes the lowest-tokenNumber waiting ticket to serving.
 */
export async function callNextTicket({ business, staffUserId }) {
  const now = new Date();
  const dateKey = await ensureDailyRollover(business, now);

  const ticket = await Ticket.findOneAndUpdate(
    { businessId: business._id, dateKey, status: 'waiting' },
    { $set: { status: 'serving', servedBy: staffUserId, calledAt: now } },
    { sort: { tokenNumber: 1 }, returnDocument: 'after' }
  );

  if (!ticket) {
    throw new AppError(404, 'NOT_FOUND', 'No waiting tickets in queue');
  }

  await emitTicketUpdated({
    businessId: business._id,
    ticket,
    serverTime: now.toISOString()
  });
  await emitQueueChanged({
    businessId: business._id,
    dateKey,
    avgServiceMinutes: business.avgServiceMinutes
  });

  return { ticket: formatStaffTicketDto(ticket) };
}

/**
 * Conditionally transitions a ticket's status using server-side ALLOWED_FROM rules.
 */
export async function transitionTicketStatus({ business, staffUserId, ticketId, targetStatus }) {
  if (!mongoose.isValidObjectId(ticketId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid ticket id');
  }

  const allowedStatuses = ALLOWED_FROM[targetStatus];
  if (!allowedStatuses || allowedStatuses.length === 0) {
    const existing = await Ticket.findOne({ _id: ticketId, businessId: business._id }).lean();
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }
    throw new AppError(409, 'CONFLICT', `Cannot transition ticket from ${existing.status} to ${targetStatus}`);
  }

  const now = new Date();
  const setFields = { status: targetStatus };
  if (targetStatus === 'serving') {
    setFields.servedBy = staffUserId;
    setFields.calledAt = now;
  } else if (targetStatus === 'cancelled') {
    setFields.cancelledAt = now;
  } else if (targetStatus === 'completed') {
    setFields.completedAt = now;
  }

  const updated = await Ticket.findOneAndUpdate(
    {
      _id: ticketId,
      businessId: business._id,
      status: { $in: allowedStatuses }
    },
    { $set: setFields },
    { returnDocument: 'after' }
  );

  if (!updated) {
    const existing = await Ticket.findOne({ _id: ticketId, businessId: business._id }).lean();
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }
    throw new AppError(409, 'CONFLICT', `Cannot transition ticket from ${existing.status} to ${targetStatus}`);
  }

  await emitTicketUpdated({
    businessId: business._id,
    ticket: updated,
    serverTime: now.toISOString()
  });
  await emitQueueChanged({
    businessId: business._id,
    dateKey: updated.dateKey,
    avgServiceMinutes: business.avgServiceMinutes
  });

  return { ticket: formatStaffTicketDto(updated) };
}
