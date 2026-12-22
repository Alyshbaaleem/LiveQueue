import { io } from 'socket.io-client';
import { API_BASE_URL } from '../api/client';

/**
 * Creates a public Socket.io client without staff auth credentials.
 * Listeners should be attached before calling socket.connect().
 */
export function createPublicSocket() {
  return io(API_BASE_URL, {
    autoConnect: false,
  });
}
