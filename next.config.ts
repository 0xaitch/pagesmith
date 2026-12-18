import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit loads its fonts and colour profile at run time; keep it as a plain Node package.
  serverExternalPackages: ["pdfkit"],
};

export default nextConfig;
