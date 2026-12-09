const ONE_YEAR = 'public, max-age=31536000, immutable';
const immutable = [{ key: 'Cache-Control', value: ONE_YEAR }];
// Version-coupled files (PDF.js worker must match pdfjs-dist; Tesseract worker/core match tesseract.js)
// keep stable URLs, so cache them for a week and revalidate instead of pinning forever.
const weekly = [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' }];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  compress: true,
  // No analytics, no telemetry: documents never leave the browser.
  poweredByHeader: false,
  // Allows a second build/start alongside a running `next dev` (NEXT_DIST_DIR=.next-build).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  experimental: {
    // Tree-shake icon/barrel imports (lucide-react ships hundreds of icons).
    optimizePackageImports: ['lucide-react', 'clsx', 'tailwind-merge'],
  },
  // PDF.js and Konva optionally require the native `canvas` package in Node.
  // The editor only runs in the browser, so stub it out.
  webpack: (config) => {
    config.resolve.alias = { ...config.resolve.alias, canvas: false, encoding: false };
    return config;
  },
  // Assets copied by scripts/copy-assets.mjs are static and rarely change; cache hard.
  async headers() {
    return [
      { source: '/fonts/:path*', headers: immutable },
      { source: '/pdfjs/:path*', headers: immutable },
      { source: '/tesseract/lang/:path*', headers: immutable },
      { source: '/tesseract/worker.min.js', headers: weekly },
      { source: '/tesseract/core/:path*', headers: weekly },
      { source: '/pdf.worker.min.mjs', headers: weekly },
    ];
  },
};
export default nextConfig;
