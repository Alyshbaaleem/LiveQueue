/**
 * Maps API and network errors into safe, friendly UI messages.
 * Never returns raw server error text.
 */
export function mapApiError(error, context = 'generic') {
  if (!error) {
    return 'Something went wrong. Please try again.';
  }

  const status = error.status;
  const code = error.code;

  if (status === 429 || code === 'RATE_LIMITED') {
    return 'Too many attempts, wait a minute.';
  }

  if (status === 0 || code === 'NETWORK_ERROR') {
    return 'Unable to reach the server. Check your connection and try again.';
  }

  if (context === 'login') {
    if (status === 401 || code === 'UNAUTHORIZED') {
      return 'Incorrect email or password.';
    }
    if (status === 400 || code === 'VALIDATION_ERROR') {
      return 'Please enter a valid email and password.';
    }
  }

  if (context === 'register') {
    if (status === 409 || code === 'CONFLICT') {
      return 'An account with this email already exists.';
    }
    if (status === 400 || code === 'VALIDATION_ERROR') {
      return 'Please check your registration details and try again.';
    }
  }

  if (context === 'callNext') {
    if (status === 404 || code === 'NOT_FOUND') {
      return 'No one is waiting';
    }
    if (status === 409 || code === 'CONFLICT') {
      return 'Queue changed, refreshed';
    }
  }

  if (context === 'ticketStatus') {
    if (status === 409 || code === 'CONFLICT') {
      return 'Queue changed, refreshed';
    }
    if (status === 404 || code === 'NOT_FOUND') {
      return 'Ticket was not found.';
    }
  }

  if (context === 'addWalkIn') {
    if (status === 409 || code === 'CONFLICT') {
      return 'Queue changed, refreshed';
    }
    if (status === 400 || code === 'VALIDATION_ERROR') {
      return 'Please check the customer name and phone number.';
    }
  }

  if (status === 401 || code === 'UNAUTHORIZED') {
    return 'Your session has expired. Please log in again.';
  }

  if (status === 403 || code === 'FORBIDDEN') {
    return 'You do not have permission to perform this action.';
  }

  if (status === 404 || code === 'NOT_FOUND') {
    return 'The requested item was not found.';
  }

  if (status === 409 || code === 'CONFLICT') {
    return 'Queue changed, refreshed';
  }

  if (status === 400 || code === 'VALIDATION_ERROR') {
    return 'Please check your input and try again.';
  }

  return 'Something went wrong on the server. Please try again.';
}
