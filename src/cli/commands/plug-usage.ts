import { UsageError } from "../../errors.js";
import { parseUsage, usageRange } from "../../plug-usage.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { reporter } from "../output.js";
import { requirePlug } from "../plug-device.js";

type Options = ClientFlags & { from?: string; to?: string };

export async function usageCommand(device: string, kind: "usage" | "energy", opts: Options) {
  const { start, end } = usageRange(opts.from, opts.to);
  const client = createClient(opts);
  const target = requirePlug(await client.resolveDevice(device));
  const model = target.device.model.toUpperCase();
  const outdoor = model === "WLPPO" || model === "WLPPO-SUB" || model === "WLPPO1";
  if (kind === "energy" && !outdoor) {
    throw new UsageError("Use an Outdoor Plug to read energy. Use `wyze usage` for an indoor plug’s on time.");
  }
  const sourceId = model === "WLPPO-SUB" ? target.parentWireId : target.wireId;
  if (!sourceId) throw new UsageError("Choose the parent Outdoor Plug. Wyze reports energy for both outlets together.");
  const days = parseUsage(await client.usage(sourceId, start, end));
  const total = days.reduce((sum, day) => sum + day.total, 0);
  const unit = outdoor ? "Wh" : "minutes";
  reporter(opts).result({
    device: target.device.id,
    scope: outdoor ? "both-outlets" : "device",
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
    unit,
    total,
    ...(outdoor ? { totalKwh: total / 1000 } : {}),
    days,
  }, days.length ? days.map((day) => `${day.start}  ${day.total} ${unit}`).join("\n") : "Wyze returned no usage records for this period.");
}
