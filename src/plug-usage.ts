import { z } from "zod";
import { ConfigError, UsageError } from "./errors.js";

const timestamp = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const wattsOrMinutes = z.union([
  z.number().nonnegative(),
  z.string().trim().regex(/^\d+(?:\.\d+)?$/).transform(Number),
]).pipe(z.number().nonnegative());
const hours = z.array(wattsOrMinutes).max(24);
const usageRecord = z.object({
  date_ts: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().positive().max(8.63e15)),
  data: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }, hours),
});
const usageReply = z.object({ usage_record_list: z.array(usageRecord) });

export function usageRange(from: string | undefined, to: string | undefined, now = Date.now()) {
  const parse = (option: string, input: string | undefined, defaultMs: number) => {
    if (input === undefined) return defaultMs;
    if (!timestamp.safeParse(input).success) throw new UsageError(`Use YYYY-MM-DD or a timestamp with a time zone for ${option}.`);
    return Date.parse(input);
  };
  const end = parse("--to", to, now);
  const start = parse("--from", from, end - 7 * 24 * 60 * 60 * 1000);
  if (!(start < end)) throw new UsageError("--from must be earlier than --to.");
  return { start, end };
}

export function parseUsage(value: unknown) {
  const parsed = usageReply.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(".");
    throw new ConfigError(`Wyze returned an unexpected usage report${field ? ` at "${field}"` : ""}.`);
  }
  const seen = new Set<number>();
  return parsed.data.usage_record_list
    .sort((a, b) => a.date_ts - b.date_ts)
    .map(({ date_ts, data }) => {
      if (seen.has(date_ts)) throw new ConfigError("Wyze returned more than one usage record for the same day.");
      seen.add(date_ts);
      return {
        start: new Date(date_ts).toISOString(),
        hourly: data.map((reading, hour) => ({ start: new Date(date_ts + hour * 3_600_000).toISOString(), value: reading })),
        total: data.reduce((sum, reading) => sum + reading, 0),
      };
    });
}
