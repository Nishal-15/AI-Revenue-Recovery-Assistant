import * as Sentry from '@sentry/node';
import { redact, redactDeep } from './common/redact';

/**
 * Sentry error monitoring for the API and the worker. Loaded first (main.ts / worker.ts).
 * Off unless SENTRY_DSN is set. Privacy: no default PII, no request bodies, cookies or headers,
 * user = id only, and every message, breadcrumb and exception value is passed through redact().
 * Budget: errors only by default; performance tracing is opt-in via SENTRY_TRACES_SAMPLE_RATE.
 */
const dsn = process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
    release: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_SHA,
    // Collect nothing personal: no user info, cookies, headers, bodies, query strings, SQL values,
    // queue payloads, AI inputs/outputs or local variables from stack frames.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      genAI: { inputs: false, outputs: false },
      stackFrameVariables: false,
    },
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0),
    maxBreadcrumbs: 30,
    beforeBreadcrumb(crumb) {
      if (crumb.message) crumb.message = redact(crumb.message);
      if (crumb.data) crumb.data = redactDeep(crumb.data);
      return crumb;
    },
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.headers;
        if (event.request.query_string) event.request.query_string = '[redacted]';
        if (event.request.url) event.request.url = redact(event.request.url.replace(/\?.*$/, ''));
      }
      if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
      if (event.message) event.message = redact(event.message);
      for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = redact(ex.value);
      if (event.extra) event.extra = redactDeep(event.extra);
      return event;
    },
  });
}

export { Sentry };
