/** Most live log streams open at once (one SSE connection each). */
export const LIVE_LOG_LIMIT = 4;

/** Fixed width of a result column (px). */
export const COLUMN_WIDTH = 300;

/** Height of the live log inside a running column (px). */
export const LOG_HEIGHT = 140;

export const VIEWS = ["columns", "tabs"] as const;
export type RunView = (typeof VIEWS)[number];
