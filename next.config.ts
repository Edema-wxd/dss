import type { NextConfig } from "next";

// Two builds come from this config:
//   Vercel (main, dev): the default.
//   Cloudflare Workers (admin, savvy-hq), with DSS_TARGET=cloudflare (npm run build:cloudflare).
//     It must fit the free Workers plan, so:
//     - Cache Components are off: OpenNext can't run them yet, and every page hung. Pages render
//       on each request instead; "use cache" stays available for the one cached function.
//     - nodemailer is swapped for a small mailer that works over Cloudflare's sockets.
//     - the server gets an empty stand-in for the PDF engine; PDFs are made in the browser.
const workers = process.env.DSS_TARGET === "cloudflare";

const nextConfig: NextConfig = {
  cacheComponents: !workers,
  partialPrefetching: !workers,
  ...(workers && { experimental: { useCache: true } }),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    ...(workers && {
      resolveAlias: {
        nodemailer: "./src/lib/nodemailer-workers.ts",
        "@react-pdf/renderer": { browser: "@react-pdf/renderer", default: "./src/lib/react-pdf-server-stub.ts" },
      },
    }),
  },
};

export default nextConfig;
