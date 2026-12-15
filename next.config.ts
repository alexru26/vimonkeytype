import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The site is fully static (local-only storage, no backend), so it can be hosted anywhere.
  output: "export",
};

export default nextConfig;
