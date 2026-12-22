
import type { NextConfig } from "next";

// A cheap CSP (from the security audit): only our own scripts, styles, images and API, so nothing can be loaded from or sent
// to another site. Production only, because 'next dev' needs eval and websockets for hot reload.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Basic hardening: no framing (clickjacking), no MIME sniffing, and no URL leaks to other sites.
  headers: () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        {
          key: "Content-Security-Policy",
          value: process.env.NODE_ENV === "production" ? csp : "frame-ancestors 'none'",
        },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    },
    // Photos are user-uploaded bytes: lock them down completely. Later rules win, and route handlers can't override config.
    { source: "/api/people/:id/avatar", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; sandbox" }] },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
