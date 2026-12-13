import { io } from 'socket.io-client';
import { API_BASE_URL } from '../api/client';

/**
 * Creates a staff Socket.io client authenticated with the user's JWT.
 * Listeners should be attached before calling socket.connect().
 */
export function createStaffSocket(token) {
  return io(API_BASE_URL, {
    auth: { token },
    autoConnect: false,
  });
}
