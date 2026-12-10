import { env } from '../config/env.js';
import { Ticket } from '../models/Ticket.js';

let _io = null;

export function setSocketServer(io) {
  _io = io;
}

export function getSocketServer() {
  return _io;
}

function logEmitError(err) {
  if (env.NODE_ENV !== 'test') {
    console.error('Socket emit error:', err?.message || 'Unknown error');
  }
}

export function pickStaffCreatedPayload(ticket) {
  return {
    ticket: {
      id: String(ticket._id),
      dateKey: ticket.dateKey,
      tokenNumber: ticket.tokenNumber,
      customerName: ticket.customerName,
      source: ticket.source,
      status: ticket.status,
      createdAt: ticket.createdAt
    }
  };
}

export function pickStaffUpdatedPayload(ticket, serverTime) {
  return {
    ticket: {
      id: String(ticket._id),
      dateKey: ticket.dateKey,
      tokenNumber: ticket.tokenNumber,
      customerName: ticket.customerName,
      source: ticket.source,
      status: ticket.status,
      servedBy: ticket.servedBy ? String(ticket.servedBy) : null,
      calledAt: ticket.calledAt ?? null,
      completedAt: ticket.completedAt ?? null,
      cancelledAt: ticket.cancelledAt ?? null,
      updatedAt: ticket.updatedAt
    },
    serverTime
  };
}

export function pickPublicPayload(ticket) {
  return {
    ticket: {
      dateKey: ticket.dateKey,
      tokenNumber: ticket.tokenNumber,
      status: ticket.status
    }
  };
}

export function pickTicketRoomUpdatedPayload({ ticket, positionAhead, estimatedWaitMinutes, serverTime }) {
  return {
    ticket: {
      dateKey: ticket.dateKey,
      tokenNumber: ticket.tokenNumber,
      status: ticket.status,
      positionAhead,
      estimatedWaitMinutes,
      calledAt: ticket.calledAt ?? null,
      completedAt: ticket.completedAt ?? null,
      cancelledAt: ticket.cancelledAt ?? null
    },
    serverTime
  };
}

export function pickTicketNearPayload({ ticket, positionAhead, estimatedWaitMinutes }) {
  return {
    ticket: {
      dateKey: ticket.dateKey,
      tokenNumber: ticket.tokenNumber,
      status: ticket.status,
      positionAhead,
      estimatedWaitMinutes
    }
  };
}

function roomHasSockets(roomName) {
  if (!_io) return false;
  const room = _io.sockets.adapter.rooms.get(roomName);
  return Boolean(room && room.size > 0);
}

export async function emitTicketCreated({ businessId, ticket }) {
  if (!_io) return;
  try {
    const bizId = String(businessId);
    _io.to(`staff:${bizId}`).emit('ticket:created', pickStaffCreatedPayload(ticket));
    _io.to(`public:${bizId}`).emit('ticket:created', pickPublicPayload(ticket));
  } catch (err) {
    logEmitError(err);
  }
}

export async function emitTicketUpdated({ businessId, ticket, serverTime }) {
  if (!_io) return;
  try {
    const bizId = String(businessId);
    const ts = serverTime || new Date().toISOString();

    _io.to(`staff:${bizId}`).emit('ticket:updated', pickStaffUpdatedPayload(ticket, ts));
    _io.to(`public:${bizId}`).emit('ticket:updated', pickPublicPayload(ticket));

    if (ticket.status !== 'waiting') {
      const ticketRoom = `ticket:${String(ticket._id)}`;
      if (roomHasSockets(ticketRoom)) {
        const positionAhead = ticket.status === 'serving' ? 0 : null;
        const estimatedWaitMinutes = ticket.status === 'serving' ? 0 : null;
        _io.to(ticketRoom).emit(
          'ticket:updated',
          pickTicketRoomUpdatedPayload({
            ticket,
            positionAhead,
            estimatedWaitMinutes,
            serverTime: ts
          })
        );
      }
    }
  } catch (err) {
    logEmitError(err);
  }
}

export async function emitQueueChanged({ businessId, dateKey, avgServiceMinutes }) {
  if (!_io) return;
  try {
    const waitingTickets = await Ticket.find({
      businessId,
      dateKey,
      status: 'waiting'
    })
      .sort({ tokenNumber: 1 })
      .select('_id dateKey tokenNumber status nearNotifiedAt calledAt completedAt cancelledAt')
      .lean();

    const serverTime = new Date().toISOString();

    for (let i = 0; i < waitingTickets.length; i += 1) {
      const ticket = waitingTickets[i];
      const room = `ticket:${String(ticket._id)}`;
      if (!roomHasSockets(room)) {
        continue;
      }

      const positionAhead = i;
      const estimatedWaitMinutes = i * avgServiceMinutes;

      _io.to(room).emit(
        'ticket:updated',
        pickTicketRoomUpdatedPayload({
          ticket,
          positionAhead,
          estimatedWaitMinutes,
          serverTime
        })
      );

      if (positionAhead <= 2 && ticket.nearNotifiedAt === null) {
        const claimed = await Ticket.findOneAndUpdate(
          {
            _id: ticket._id,
            businessId,
            status: 'waiting',
            nearNotifiedAt: null
          },
          { $set: { nearNotifiedAt: new Date() } },
          { returnDocument: 'after' }
        );

        if (claimed) {
          _io.to(room).emit(
            'ticket:near',
            pickTicketNearPayload({
              ticket,
              positionAhead,
              estimatedWaitMinutes
            })
          );
        }
      }
    }
  } catch (err) {
    logEmitError(err);
  }
}
