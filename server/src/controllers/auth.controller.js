import { getCurrentSession, loginUser, registerBusinessAndOwner } from '../services/auth.service.js';

export async function register(req, res) {
  const result = await registerBusinessAndOwner(req.body);
  res.status(201).json(result);
}

export async function login(req, res) {
  const result = await loginUser(req.body);
  res.status(200).json(result);
}

export async function me(req, res) {
  const result = await getCurrentSession({ user: req.user, business: req.business });
  res.status(200).json(result);
}
