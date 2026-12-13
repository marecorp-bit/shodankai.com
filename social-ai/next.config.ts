import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  outputFileTracingIncludes: { "/**": ["./assets/fonts/**", "./db/**"] },
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
};
export default nextConfig;
