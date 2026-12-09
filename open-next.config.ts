// Cloudflare Workers build of the app (the admin branch, served at savvy-hq.digitalsavvystudios.com).
// Vercel ignores this file; main and dev still deploy there.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const config = {
  ...defineCloudflareConfig({}),
  // Always the Workers flavour of the app (see next.config.ts), whatever command starts the build:
  // `npx opennextjs-cloudflare build` alone would make the Vercel flavour, whose Cache Components
  // hang on Workers and leave every later request failing.
  buildCommand: "DSS_TARGET=cloudflare npx next build",
};

export default config;
