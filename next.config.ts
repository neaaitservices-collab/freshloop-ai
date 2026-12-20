import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Dynamic RSC prefetches must not be reused after a role change. 0 is the Next default;
    // keep it explicit so a protected click refetches instead of replaying an older payload.
    staleTimes: {
      dynamic: 0,
    },
  },
  /**
   * Prisma must load generated delegates from node_modules at runtime (not a stale Turbopack bundle).
   * pdfjs-dist's legacy build dynamically imports ./pdf.worker.mjs next to itself. Bundling
   * pdf.mjs into .next/server/chunks makes that import look for the worker inside the chunk
   * directory, which is missing on Vercel.
   */
  serverExternalPackages: [
    "@prisma/client",
    "@prisma/client/runtime/library",
    "prisma",
    "pdfjs-dist",
    "exceljs",
  ],
  outputFileTracingIncludes: {
    // Turbopack matches the app file path. `[id]` is a glob character class,
    // and the `/route` suffix keeps the worker off nested price-list handlers.
    "/api/admin/suppliers/*/price-lists/route": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
  },
  async headers() {
    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(self)" },
      {
        key: "Content-Security-Policy-Report-Only",
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https://*.supabase.co",
          "font-src 'self' data:",
          "media-src 'self' blob:",
          "connect-src 'self'",
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ].join("; "),
      },
      ...(process.env.NODE_ENV === "production"
        ? [
            {
              key: "Strict-Transport-Security",
              value: "max-age=63072000; includeSubDomains",
            },
          ]
        : []),
    ];
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/dashboard",
        destination: "/admin",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
