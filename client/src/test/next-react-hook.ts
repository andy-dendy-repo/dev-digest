/* Setup file (runs first): sends CommonJS `require("react")` to Next's bundled React.
   Vite's aliases (vitest.config.ts) only cover ES imports; CJS dependencies such as
   next-intl, use-intl and next/* call `require` natively and would otherwise load
   node_modules React next to Next's — two Reacts, and every hook call fails.
   Same technique as Next's own server (next/dist/server/require-hook.js). */
import Module from "node:module";
import { NEXT_REACT_MODULES } from "./next-react";

type ResolveFilename = (request: string, ...rest: unknown[]) => string;
const mod = Module as unknown as { _resolveFilename: ResolveFilename };
const resolveFilename = mod._resolveFilename;

mod._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, NEXT_REACT_MODULES[request] ?? request, ...rest);
};
