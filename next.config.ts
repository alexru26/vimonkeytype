import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The site is fully static (local-only storage, no backend), so it can be hosted anywhere.
  output: "export",
  // Each page is a folder with an index.html, which every static host serves.
  trailingSlash: true,
  // The path the site is served under, such as "/vimonkeytype" on GitHub
  // Pages. Empty at the root of a domain.
  basePath: process.env.BASE_PATH ?? "",
};

export default nextConfig;
