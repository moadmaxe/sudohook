/** Dates in a named time zone (Europe/Paris…), summer time included. */
const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" })));
  return f;
}
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function partsIn(tz: string, ms: number) {
  const o: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(ms))) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, min: +o.minute, wd: WD.indexOf(o.weekday) };
}
/** The moment for a local date and time in `tz`. The day may overflow into the next month. */
export function zonedIn(tz: string, y: number, m: number, d: number, h: number, min: number) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let t = want;
  for (let i = 0; i < 3; i++) { const p = partsIn(tz, t); t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min); }
  return t;
}
export function validZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return true; } catch { return false; }
}
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
