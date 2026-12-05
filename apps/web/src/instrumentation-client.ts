/**
 * Browser error monitoring (Sentry). Off unless NEXT_PUBLIC_SENTRY_DSN is set, and only then is the
 * SDK downloaded, so pages stay light when it's off.
 * Privacy: nothing personal is collected (no user details, cookies, headers, bodies or query
 * strings), URLs lose their query string, and messages are redacted. No session replay.
 * Budget: errors only; no performance tracing.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  void Promise.all([import('@sentry/nextjs'), import('@/lib/redact')]).then(([Sentry, { redact }]) => {
    Sentry.init({
      dsn,
      environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
      tracesSampleRate: 0,
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, stackFrameVariables: false },
      beforeBreadcrumb(crumb) {
        if (crumb.message) crumb.message = redact(crumb.message);
        if (crumb.data?.url && typeof crumb.data.url === 'string') crumb.data.url = crumb.data.url.replace(/\?.*$/, '');
        return crumb;
      },
      beforeSend(event) {
        if (event.request) {
          delete event.request.headers;
          delete event.request.cookies;
          delete event.request.data;
          delete event.request.query_string;
          if (event.request.url) event.request.url = event.request.url.replace(/\?.*$/, '');
        }
        delete event.user;
        if (event.message) event.message = redact(event.message);
        for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = redact(ex.value);
        return event;
      },
    });
  });
}
