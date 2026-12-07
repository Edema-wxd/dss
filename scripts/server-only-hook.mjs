// For command-line scripts that reuse HQ's server code, which is written for Next's bundler:
// - "server-only" (a marker Next provides at build time) resolves to an empty module
// - imports without an extension find their file: .ts or .tsx for the app's own, .js for
//   packages without an exports map (next/server)
// Load with node --import ./scripts/server-only-hook.mjs.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
        try {
          return await next(specifier, context);
        } catch (e) {
          if (/\\.[cm]?[jt]sx?$/.test(specifier) || !specifier.includes("/")) throw e;
          for (const ext of [".ts", ".tsx", "/index.ts", ".js"]) {
            try {
              return await next(specifier + ext, context);
            } catch {}
          }
          throw e;
        }
      }`),
  import.meta.url,
);
