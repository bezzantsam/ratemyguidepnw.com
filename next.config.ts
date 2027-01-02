import type { NextConfig } from 'next';

// Sent with every response. Nothing frames this site and the site frames nothing, so framing is refused outright.
// The content policy holds only directives every page already meets: there is no <base>, <object> or <embed>, and every form
// posts to this site (Stripe and sign-in are page navigations, not form submissions). It has no script-src on purpose:
// Next.js inlines its page data as scripts, so a script policy needs per-request nonces, which would make cached pages dynamic.
// Clipboard and share are left alone because the copy and share buttons use them. Choosing a photo does not use the camera permission.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // The booking link leaves for a guide's own site with no referrer (lib/premium-booking/handler.mjs). A header set here wins over
      // the route's, and the last matching rule wins here, so that stricter value is repeated.
      { source: '/api/guide-premium/booking', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ];
  },
};
export default nextConfig;
