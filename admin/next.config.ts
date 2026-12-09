import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets a production build live next to a running `next dev` (which owns .next).
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  /* config options here */
  cacheComponents: true,
  // Lets phones on the local network load dev JS/HMR (otherwise pages render but nothing is clickable).
  // Covers iPhone hotspot and typical home/office LAN ranges; dev-only, ignored in production.
  allowedDevOrigins: ["172.20.10.*", "192.168.*.*", "10.*.*.*"],
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.r2.dev",
      },
      {
        protocol: "https",
        hostname: "timetracking-test-rwme.vercel.app",
      },
    ],
  },
};

export default nextConfig;
