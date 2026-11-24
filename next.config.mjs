/** @type {import('next').NextConfig} */
const nextConfig = {
  // Don't advertise the framework.
  poweredByHeader: false,

  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          // Clickjacking: never allow this app inside a frame. CSP is limited to frame-ancestors
          // on purpose — a full script/style CSP would need Clerk + PostHog allowances.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
