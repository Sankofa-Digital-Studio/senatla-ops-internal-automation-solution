import { test as base } from 'playwright/test';

export const hostedOrigin = new URL(process.env.SENATLA_HOSTED_URL || 'https://senatla-ops.vercel.app');
export const bypassConfigured = Boolean(process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim());

export const test = base.extend({
  context: async ({ context }, use) => {
    const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
    if (secret) {
      const { hostname, origin } = hostedOrigin;
      const trustedHost = hostname === 'senatla-ops.vercel.app'
        || hostname === 'senatla-ops-uat.vercel.app'
        || hostname === 'senatla-ops-dev.vercel.app'
        || /^senatla-[a-z0-9-]+-ohhttooexcivs-projects\.vercel\.app$/.test(hostname);
      if (!trustedHost || hostedOrigin.href !== `https://${hostname}/`) {
        throw new Error('Vercel bypass requires a trusted Senatla HTTPS origin.');
      }

      // Exchange the header for an origin-scoped cookie before launching a page.
      // Page and API requests then use the cookie jar without forwarding the header.
      const runtimeUrl = `${origin}/assets/runtime-config.json`;
      const response = await context.request.get(runtimeUrl, {
        maxRedirects: 0,
        headers: {
          'x-vercel-protection-bypass': secret,
          'x-vercel-set-bypass-cookie': 'true',
        },
      });
      const status = response.status();
      if (!response.ok() && (status < 300 || status >= 400)) {
        throw new Error(`Vercel bypass bootstrap failed with HTTP ${status}.`);
      }

      // Vercel may exchange the header for the cookie with a redirect. Probe the
      // fixed same-origin URL again without the header instead of following it.
      const cookieProbe = await context.request.get(runtimeUrl, { maxRedirects: 0 });
      if (!cookieProbe.ok()) {
        throw new Error(`Vercel cookie verification failed with HTTP ${cookieProbe.status()}.`);
      }
    }

    await use(context);
  },
  request: async ({ context }, use) => {
    await use(context.request);
  },
});
