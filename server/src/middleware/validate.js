import { z } from 'zod';
import { AppError } from '../utils/AppError.js';

function formatZodIssues(error) {
  const flattened = z.flattenError(error);
  const details = [];
  for (const [field, messages] of Object.entries(flattened.fieldErrors)) {
    for (const message of messages || []) {
      details.push({ field, message });
    }
  }
  for (const message of flattened.formErrors) {
    details.push({ field: 'body', message });
  }
  return details;
}

/**
 * Validates request body/params/query with Zod 4 schemas without mutating Express 5 read-only req.query.
 */
export function validate({ body, params, query } = {}) {
  return (req, _res, next) => {
    if (params) {
      const parsedParams = params.safeParse(req.params);
      if (!parsedParams.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', formatZodIssues(parsedParams.error));
      }
      req.validatedParams = parsedParams.data;
    }

    if (query) {
      const parsedQuery = query.safeParse(req.query);
      if (!parsedQuery.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', formatZodIssues(parsedQuery.error));
      }
      req.validatedQuery = parsedQuery.data;
    }

    if (body) {
      const parsedBody = body.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', formatZodIssues(parsedBody.error));
      }
      req.body = parsedBody.data;
    }

    next();
  };
}
