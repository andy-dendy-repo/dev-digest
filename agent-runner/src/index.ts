/**
 * @devdigest/agent-runner — CI entry point, bundled by `ncc` into
 * `dist/index.js` and run as `node .devdigest/runner/index.js`.
 *
 * This file ALWAYS runs the CLI. Don't add an "is this the main module?" check:
 * when it guesses wrong (symlinked path, space in the path) the process does
 * nothing and exits 0, so CI goes green without a review. Tests import `main.ts`.
 */
import { main } from './main.js';

process.exitCode = await main();
