import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg", "node:sqlite", "web-push"],
};

export default nextConfig;
