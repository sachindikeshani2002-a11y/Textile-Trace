import type { ErrorRequestHandler } from 'express';
import { AuthError } from '../services/authError.js';

const clientMessages: Record<number, string> = {
  400: 'Invalid request or malformed JSON body.',
  403: 'Origin is not allowed by CORS.',
  413: 'Request body exceeds the 1 MB limit.',
  415: 'Unsupported request encoding or content type.',
};

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (res.headersSent) {
    console.error('Unhandled request error.');
    res.destroy();
    return;
  }

  const status = error instanceof Error && 'status' in error ? error.status : undefined;
  const statusCode = typeof status === 'number' && Number.isInteger(status) &&
    status >= 400 && status < 500 ? status : 500;

  if (statusCode === 500) {
    // Driver/validation errors may embed credentials, hashes, or submitted values.
    console.error('Unhandled request error.');
  }

  res.status(statusCode).json({
    error: {
      message: statusCode === 500
        ? 'Internal server error.'
        : error instanceof AuthError ? error.message
          : clientMessages[statusCode] ?? 'Request could not be processed.',
    },
  });
};
