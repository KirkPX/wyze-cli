import { randomInt } from "node:crypto";
import { z } from "zod";

const digitString = z.string().regex(/^\d+$/).transform(Number);
export const vendorInteger = z.union([z.number(), digitString]).pipe(z.number().int());
export const timerReply = z.object({
  action_value: vendorInteger.pipe(z.union([z.literal(0), z.literal(1)])),
  delay_time: vendorInteger.pipe(z.number().nonnegative()),
  plan_execute_ts: vendorInteger,
});
export const propertyValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const scheduleSchema = z.looseObject({
  auto_id: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
  is_enable: vendorInteger.pipe(z.union([z.literal(0), z.literal(1)])),
  auto_name: z.string().optional(),
  trigger_setting: z.record(z.string(), z.json()),
  trigger_list: z.array(z.looseObject({
    trigger_key: z.string().min(1),
    trigger_index: vendorInteger,
    trigger_params: z.record(z.string(), z.json()),
  })),
  action_list: z.array(z.looseObject({
    action_key: z.literal("send_local_auto"),
    action_index: vendorInteger,
    action_params: z.record(z.string(), z.json()),
  })).min(1),
});

export type PlugSchedule = z.infer<typeof scheduleSchema>;

export function awayRule(date = new Date()): string[] {
  const toUtc = (localMinutes: number, state: number) => {
    const minutes = (localMinutes + date.getTimezoneOffset() + 1440) % 1440;
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}${String(minutes % 60).padStart(2, "0")}${state}`;
  };
  const rule: string[] = [];
  for (const [start, end] of [[360, 540], [1080, 1380]] as const) {
    let minute = start;
    while (end - minute > 15) {
      minute += randomInt(1, Math.min(60, end - minute - 1) + 1);
      rule.push(toUtc(minute, 1));
      minute += randomInt(1, Math.min(60, end - minute) + 1);
      rule.push(toUtc(minute, 0));
    }
  }
  return rule;
}
