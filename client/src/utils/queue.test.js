import { describe, expect, it } from 'vitest';
import {
  applyTicketCreated,
  applyTicketUpdated,
  partitionQueueTickets,
} from './queue';

describe('queue socket state helpers', () => {
  it('adds a new ticket on ticket:created and avoids overwriting existing ticket', () => {
    const tracker = new Map();
    const initial = [];
    const created = {
      id: 't1',
      tokenNumber: 1,
      customerName: 'Amina',
      status: 'waiting',
    };

    const afterCreate = applyTicketCreated(initial, created, tracker);
    expect(afterCreate).toHaveLength(1);

    const updated = applyTicketUpdated(
      afterCreate,
      { ...created, status: 'serving' },
      '2026-12-12T10:00:05.000Z',
      tracker,
    );
    expect(updated[0].status).toBe('serving');

    // Late duplicate created event must not revert status back to waiting
    const afterLateCreate = applyTicketCreated(updated, created, tracker);
    expect(afterLateCreate[0].status).toBe('serving');
  });

  it('ignores ticket:updated events with an older serverTime and preserves customerPhone', () => {
    const tracker = new Map();
    const initial = [
      {
        id: 't1',
        tokenNumber: 1,
        customerName: 'Bilal',
        customerPhone: '+923001234567',
        status: 'waiting',
      },
    ];

    const newer = applyTicketUpdated(
      initial,
      { id: 't1', tokenNumber: 1, customerName: 'Bilal', status: 'completed' },
      '2026-12-12T10:00:10.000Z',
      tracker,
    );
    expect(newer[0].status).toBe('completed');
    expect(newer[0].customerPhone).toBe('+923001234567');

    // Older out-of-order event must be ignored
    const stale = applyTicketUpdated(
      newer,
      { id: 't1', tokenNumber: 1, customerName: 'Bilal', status: 'serving' },
      '2026-12-12T10:00:05.000Z',
      tracker,
    );
    expect(stale[0].status).toBe('completed');
  });

  it('partitions tickets into serving, waiting ordered by tokenNumber, and finished', () => {
    const tickets = [
      { id: '1', tokenNumber: 3, status: 'waiting' },
      { id: '2', tokenNumber: 1, status: 'completed' },
      { id: '3', tokenNumber: 2, status: 'serving' },
      { id: '4', tokenNumber: 5, status: 'waiting' },
      { id: '5', tokenNumber: 4, status: 'no_show' },
    ];

    const { serving, waiting, finished } = partitionQueueTickets(tickets);
    expect(serving.map((t) => t.tokenNumber)).toEqual([2]);
    expect(waiting.map((t) => t.tokenNumber)).toEqual([3, 5]);
    expect(finished.map((t) => t.tokenNumber)).toEqual([4, 1]);
  });
});
