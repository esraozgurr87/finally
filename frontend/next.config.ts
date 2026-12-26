import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/** Production is a static export. The /api proxy exists only in `next dev`. */
export default function config(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    const backend = process.env.BACKEND_URL ?? "http://localhost:8001";
    return {
      compress: false, // gzip would buffer the SSE stream
      rewrites: async () => [{ source: "/api/:path*", destination: `${backend}/api/:path*` }],
    };
  }
  return { output: "export" };
}
