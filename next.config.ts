import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // standalone output untuk image Docker ramping (lihat Dockerfile)
  output: "standalone",
  eslint: {
    // lint dijalankan terpisah di CI (`npm run lint`) agar build cepat
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
