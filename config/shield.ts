import { defineConfig } from '@adonisjs/shield'

const shieldConfig = defineConfig({
  /**
   * Configure CSP policies for your app. Refer documentation
   * to learn more.
   */
  csp: {
    /**
     * Enable the Content-Security-Policy header.
     */
    enabled: false,

    /**
     * Per-resource CSP directives.
     */
    directives: {},

    /**
     * Report violations without blocking resources.
     */
    reportOnly: false,
  },

  /**
   * Configure CSRF protection options. Refer documentation
   * to learn more.
   */
  csrf: {
    /**
     * Enable CSRF token verification for state-changing requests.
     */
    enabled: true,

    /**
     * Route patterns to exclude from CSRF checks.
     * Useful for external webhooks or API endpoints.
     *
     * `/webhooks/smtp/:connectorId/:secret` (docs/plans/16-email-tracking.md) is hit by an
     * external SMTP provider, which never carries a CSRF token — the
     * `/track/*` routes are all `GET`, already exempt by verb, so no entry
     * is needed for those.
     *
     * A function rather than a static list — `exceptRoutes` matches on
     * `ctx.route.pattern` verbatim (no wildcard support), and every route
     * under `/api/v1/*` is exempt: it's the external contacts API,
     * authenticated by a Bearer API key (`middleware.apiKeyAuth()`), never a
     * browser session, so there's no CSRF token to carry either.
     */
    exceptRoutes: (ctx) =>
      ctx.route?.pattern === '/webhooks/smtp/:connectorId/:secret' ||
      ctx.route?.pattern === '/unsubscribe/:token/one-click' ||
      Boolean(ctx.route?.pattern.startsWith('/api/v1/')),

    /**
     * Expose an encrypted XSRF-TOKEN cookie for frontend HTTP clients.
     */
    enableXsrfCookie: true,

    /**
     * HTTP methods protected by CSRF validation.
     */
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
  },

  /**
   * Control how your website should be embedded inside
   * iframes.
   */
  xFrame: {
    /**
     * Enable the X-Frame-Options header.
     */
    enabled: true,

    /**
     * Block all framing attempts. Default value is DENY.
     */
    action: 'DENY',
  },

  /**
   * Force browser to always use HTTPS.
   */
  hsts: {
    /**
     * Enable the Strict-Transport-Security header.
     */
    enabled: true,

    /**
     * HSTS policy duration remembered by browsers.
     */
    maxAge: '180 days',
  },

  /**
   * Disable browsers from sniffing content types and rely only
   * on the response content-type header.
   */
  contentTypeSniffing: {
    /**
     * Enable X-Content-Type-Options: nosniff.
     */
    enabled: true,
  },
})

export default shieldConfig
