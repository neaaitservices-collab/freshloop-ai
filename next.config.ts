import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    // Dynamic RSC prefetches must not be reused after a role change. 0 is the Next default;
    // keep it explicit so a protected click refetches instead of replaying an older payload.
    staleTimes: {
      dynamic: 0,
    },
  },
  /** Prisma must load generated delegates from node_modules at runtime (not a stale Turbopack bundle). */
  serverExternalPackages: [
    "@prisma/client",
    "@prisma/client/runtime/library",
    "prisma",
  ],
  async headers() {
    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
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
