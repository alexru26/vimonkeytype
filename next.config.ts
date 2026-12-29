import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The site is fully static (local-only storage, no backend), so it can be hosted anywhere.
  output: "export",
  // Each page is a folder with an index.html, which every static host serves.
  trailingSlash: true,
};

export default nextConfig;
