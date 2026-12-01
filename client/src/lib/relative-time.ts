/**
 * Reference "now" for relative-time labels: `now`, unless `iso` is later (clock skew, or a result
 * that finished after the last tick), in which case `iso` itself, so the label reads "now"
 * instead of "in 40 seconds". An unparseable `iso` yields `now`.
 */
export function clampNow(iso: string, now: Date): Date {
  const t = Date.parse(iso);
  return t > now.getTime() ? new Date(t) : now;
}
