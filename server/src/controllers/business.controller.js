import { rotateBusinessJoinCode, setBusinessPublicJoin } from '../services/business.service.js';

export async function rotateJoinCode(req, res) {
  const result = await rotateBusinessJoinCode({ businessId: req.user.businessId });
  res.status(200).json(result);
}

export async function updatePublicJoin(req, res) {
  const result = await setBusinessPublicJoin({
    businessId: req.user.businessId,
    enabled: req.body.enabled
  });
  res.status(200).json(result);
}
