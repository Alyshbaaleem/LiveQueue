import { createStaffMember, listBusinessStaff, setStaffActiveStatus } from '../services/staff.service.js';

export async function listStaff(req, res) {
  const staff = await listBusinessStaff({ businessId: req.user.businessId });
  res.status(200).json({ staff });
}

export async function createStaff(req, res) {
  const user = await createStaffMember({
    businessId: req.user.businessId,
    name: req.body.name,
    email: req.body.email,
    password: req.body.password
  });
  res.status(201).json({ user });
}

export async function updateStaffStatus(req, res) {
  const io = req.app.get('io');
  const user = await setStaffActiveStatus({
    businessId: req.user.businessId,
    actorUserId: req.user.id,
    targetUserId: req.params.id,
    isActive: req.body.isActive,
    onDeactivate: io
      ? async (userId) => {
          io.in(`user:${userId}`).disconnectSockets(true);
        }
      : undefined
  });
  res.status(200).json({ user });
}
