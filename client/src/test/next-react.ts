/* The React build Next's App Router actually runs. Next does not render with the
   `react` / `react-dom` in node_modules: it aliases them to its own bundled copy
   (next/dist/compiled/*), which can lag behind the installed version — e.g. it has
   no `React.useEffectEvent`. Tests resolve React to that same copy, so code calling
   an API the app can't use fails in vitest instead of crashing the page.
   Mirrors the browser aliases in next/dist/build/create-compiler-aliases.js. */
import path from "node:path";

const compiled = path.resolve(__dirname, "../../node_modules/next/dist/compiled");

/** Bare specifier → file in Next's bundled React. */
export const NEXT_REACT_MODULES: Readonly<Record<string, string>> = {
  react: path.join(compiled, "react/index.js"),
  "react/jsx-runtime": path.join(compiled, "react/jsx-runtime.js"),
  "react/jsx-dev-runtime": path.join(compiled, "react/jsx-dev-runtime.js"),
  "react-dom": path.join(compiled, "react-dom/index.js"),
  "react-dom/client": path.join(compiled, "react-dom/client.js"),
};
