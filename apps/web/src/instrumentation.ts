import { reportError } from '@arena/shared';
import type { Instrumentation } from 'next';

/** Server-side errors from pages, route handlers and server actions go to Sentry (if configured). */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  await reportError(process.env.SENTRY_DSN, error, {
    platform: 'web-server',
    environment: process.env.NODE_ENV,
    tags: { route: context.routePath, kind: context.routeType, method: request.method },
  });
};
