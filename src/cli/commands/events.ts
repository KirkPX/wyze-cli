import { downloadMedia } from "../../download-media.js";
import { UsageError } from "../../errors.js";
import { usageRange } from "../../plug-usage.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";

type EventOptions = ClientFlags & { from?: string; to?: string; count?: string; value?: string; tags?: string; oldest?: boolean; device?: string };

function query(opts: EventOptions) {
  const { start, end } = usageRange(opts.from, opts.to, Date.now());
  const count = Number(opts.count ?? "20");
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new UsageError("Choose a count from 1 to 20.");
  const ids = (s?: string) => {
    if (!s) return [];
    if (!/^\d+(?:,\d+)*$/.test(s)) throw new UsageError("Pass event and tag codes as comma-separated numbers.");
    return s.split(",").map(Number);
  };
  return { begin: opts.from ? start : end - 86_400_000, end, count, values: ids(opts.value), tags: ids(opts.tags), oldest: Boolean(opts.oldest) };
}

export async function eventsCommand(opts: EventOptions) {
  const args = query(opts);
  const client = createClient(opts);
  const devices = opts.device ? [(await client.resolveDevice(opts.device)).wireId] : [];
  const events = await client.events({ ...args, devices });
  const output = events.map(({ file_list, ...event }) => ({
    ...event, files: file_list?.map(({ file_id, type }) => ({ id: file_id ?? null, type })) ?? [],
  }));
  reporter(opts).result({ events: output }, output.map((event) =>
    `${event.event_id}  ${event.device_mac}  ${new Date(event.event_ts).toISOString()}`).join("\n") || "No matching Wyze events.");
}

export async function eventMarkCommand(device: string, id: string, opts: WriteOptions & { unread?: boolean }) {
  if (!opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  await deviceWrite(target.device, `Mark event ${id} on ${target.device.name} as ${opts.unread ? "unread" : "read"}`, opts,
    () => client.markEvent(target, id, !opts.unread));
}

export async function eventDownloadCommand(device: string, id: string, output: string, opts: EventOptions & WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const args = query(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  const events = await client.events({ ...args, devices: [target.wireId] });
  const url = events.find((event) => event.event_id === id && event.device_mac === target.wireId)
    ?.file_list?.find((file) => file.type === 2)?.url;
  if (!url) throw new UsageError("No video was returned for this event.", "Use the event timestamp to narrow --from and --to, then try again.");
  await deviceWrite(target.device, `Save recording ${id} to ${output}`, opts, () => downloadMedia(url, output), `Saved recording to ${output}.`);
}
