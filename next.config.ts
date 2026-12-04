import type { NextConfig } from "next";

const enableStandalone =
  process.env.NEXT_OUTPUT_STANDALONE === "true" ||
  (process.env.NEXT_OUTPUT_STANDALONE !== "false" && process.platform !== "win32");

const nextConfig: NextConfig = {
  ...(enableStandalone ? { output: "standalone" as const } : {}),
  serverExternalPackages: ["@prisma/client", "prisma", "bcryptjs"],
};

export default nextConfig;
