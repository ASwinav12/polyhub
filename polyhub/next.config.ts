import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// Content Security Policy. 'unsafe-inline' is required for the Next.js runtime
// and the theme bootstrap script; 'unsafe-eval' is only added for dev source maps.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://i.ytimg.com https://*.supabase.co",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "frame-src 'self' https://*.supabase.co https://www.youtube-nocookie.com https://www.youtube.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  // The workspace preview reaches the dev server through a *.e2b.app host.
  // Next.js rejects /_next/* requests (scripts, HMR socket) from hosts that are
  // not listed here, which leaves the page on its server-rendered state.
  allowedDevOrigins: ["**.e2b.app"],
  // Tailwind CSS v4 is compiled by the Turbopack loader (create-next-app setup).
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Live, per-user data: use conventional dynamic rendering instead of Cache Components.
  cacheComponents: false,
  // pdf.js and cheerio are loaded from node_modules at runtime by Node route handlers.
  serverExternalPackages: ["pdfjs-dist", "cheerio"],
  // pdfjs-dist v4 loads its Node fake worker via dynamic import("./pdf.worker.mjs"),
  // which @vercel/nft cannot statically detect. Without tracing it explicitly,
  // /api/ingestion/run and /api/analyze-document fail in the Vercel lambda with
  // "Setting up fake worker failed: Cannot find module './pdf.worker.mjs'".
  outputFileTracingIncludes: {
    "/api/ingestion/run": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    "/api/analyze-document": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "i.ytimg.com" }],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Frame protection is enabled for production builds only so the
          // local development preview can be embedded by the workspace viewer.
          ...(isDev ? [] : [{ key: "X-Frame-Options", value: "SAMEORIGIN" }]),
        ],
      },
    ];
  },
};

export default nextConfig;
