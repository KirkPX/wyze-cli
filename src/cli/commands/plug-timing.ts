import { ConfigError, UsageError } from "../../errors.js";
import { scheduleSchema } from "../../plug-timing.js";
import { requirePlug } from "../plug-device.js";
import { createClient } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";

export async function timerCommand(device: string, operation: "show" | "set" | "cancel", opts: WriteOptions, state?: string, delay?: string) {
  if (operation !== "show" && !opts.dryRun) assertWritable(opts);
  if (operation === "set" && (!/^[1-9]\d*$/.test(delay ?? "") || !Number.isSafeInteger(Number(delay)) || Number(delay) > 2_147_483_647)) {
    throw new UsageError("Pass a positive number of seconds for the plug timer.");
  }
  if (operation === "set" && state !== "on" && state !== "off") throw new UsageError("Pick on or off for the plug timer.");
  const client = createClient(opts);
  const target = requirePlug(await client.resolveDevice(device));
  if (operation === "show") {
    const timer = await client.timer(target);
    reporter(opts).result({ device: target.device.id, timer }, timer
      ? `${target.device.name} will turn ${timer.action_value === 1 ? "on" : "off"} on the timer.`
      : `${target.device.name} has no active timer.`);
    return;
  }
  if (operation === "cancel") {
    await deviceWrite(target.device, `Cancel the timer for ${target.device.name}`, opts, () => client.cancelTimer(target));
    return;
  }
  const power = state as "on" | "off";
  const seconds = Number(delay);
  await deviceWrite(target.device, `Turn ${target.device.name} ${power} after ${seconds} seconds`, opts, () => client.setTimer(target, power, seconds));
}

export async function awayCommand(device: string, action: string, opts: WriteOptions) {
  if (!["show", "on", "off"].includes(action)) throw new UsageError("Choose show, on, or off for Vacation Mode.");
  if (action !== "show" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = requirePlug(await client.resolveDevice(device));
  if (action === "show") {
    const value = (await client.properties(target, ["P1614"])).find((property) => property.pid === "P1614")?.pvalue;
    const enabled = value === "1" || value === 1 || value === true ? true
      : value === "0" || value === 0 || value === false ? false : null;
    reporter(opts).result({ device: target.device.id, enabled }, `Vacation Mode on ${target.device.name} is ${enabled === null ? "unknown" : enabled ? "on" : "off"}.`);
    return;
  }
  await deviceWrite(target.device, `Turn Vacation Mode ${action} on ${target.device.name}`, opts, () => client.setAwayMode(target, action === "on"));
}

export async function scheduleCommand(device: string, action: "list" | "add" | "set" | "delete", opts: WriteOptions & BodyOptions, id?: string) {
  if (action !== "list" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = requirePlug(await client.resolveDevice(device));
  if (target.device.model === "WLPP1") {
    throw new ConfigError("The classic WLPP1 uses Wyze cloud Automations for schedules. These commands manage schedules stored on the plug.");
  }
  const schedules = action === "add" ? [] : await client.schedules(target);
  if (action === "list") {
    reporter(opts).result({ device: target.device.id, schedules }, schedules.length
      ? schedules.map((rule) => `${rule.auto_id ?? "?"}  ${rule.auto_name ?? "Schedule"}  ${rule.is_enable ? "on" : "off"}`).join("\n")
      : "No schedules stored on this plug.");
    return;
  }
  if (action !== "add" && !schedules.some((rule) => String(rule.auto_id) === id)) {
    throw new UsageError("That schedule is not listed for this plug.");
  }
  if (action === "delete") {
    await deviceWrite(target.device, `Delete schedule ${id} from ${target.device.name}`, opts, () => client.deleteSchedule(target, id!));
    return;
  }
  const parsed = scheduleSchema.safeParse(await readJsonBody(opts));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(".") || "data";
    throw new UsageError(`Supply a Wyze schedule as JSON. Check ${field}.`, "Use a schedule from `wyze schedules list <device> --json` as a starting point.");
  }
  const rule = { ...parsed.data, auto_id: id };
  await deviceWrite(target.device, `${action === "add" ? "Add a schedule" : `Update schedule ${id}`} on ${target.device.name}`, opts, () => client.saveSchedule(target, rule));
}
