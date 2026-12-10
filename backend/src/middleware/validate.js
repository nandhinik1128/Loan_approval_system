// Express middleware that validates req.body / req.query against a zod schema and replaces it with the parsed
// (coerced, defaulted, unknown-key-stripped) result. Failures become a uniform 422 listing every problem at once.

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({ field: issue.path.join('.') || source, message: issue.message }));
      return next(new HttpError(422, issues.map((issue) => issue.message).join('; '), issues));
    }
    req[source] = result.data;
    return next();
  };
}

// Wraps async handlers so a rejected promise reaches the central error handler instead of hanging the request.
export const asyncHandler = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
