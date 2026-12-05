import type { ErrorRequestHandler } from 'express';

const clientMessages: Record<number, string> = {
  400: 'Invalid request or malformed JSON body.',
  403: 'Origin is not allowed by CORS.',
  413: 'Request body exceeds the 1 MB limit.',
  415: 'Unsupported request encoding or content type.',
};

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const status = error instanceof Error && 'status' in error ? error.status : undefined;
  const statusCode = typeof status === 'number' && Number.isInteger(status) &&
    status >= 400 && status < 500 ? status : 500;

  if (statusCode === 500) {
    console.error('Unhandled request error:', error);
  }

  res.status(statusCode).json({
    error: {
      message: statusCode === 500
        ? 'Internal server error.'
        : clientMessages[statusCode] ?? 'Request could not be processed.',
    },
  });
};
