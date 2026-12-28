import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // No page resizes images on the server, so keep that public endpoint closed.
  images: { unoptimized: true }
};

export default nextConfig;
