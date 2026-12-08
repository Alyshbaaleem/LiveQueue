import {
  callNextTicket,
  createStaffTicket,
  listTickets,
  transitionTicketStatus
} from '../services/queue.service.js';

export async function getTickets(req, res) {
  const result = await listTickets({
    business: req.business,
    ...req.validatedQuery
  });
  res.status(200).json(result);
}

export async function postTicket(req, res) {
  const result = await createStaffTicket({
    business: req.business,
    customerName: req.body.customerName,
    customerPhone: req.body.customerPhone
  });
  res.status(201).json(result);
}

export async function postCallNext(req, res) {
  const result = await callNextTicket({
    business: req.business,
    staffUserId: req.user.id
  });
  res.status(200).json(result);
}

export async function patchTicketStatus(req, res) {
  const result = await transitionTicketStatus({
    business: req.business,
    staffUserId: req.user.id,
    ticketId: req.params.ticketId,
    targetStatus: req.body.status
  });
  res.status(200).json(result);
}
