import { z } from "zod";
import { UsageError } from "../../errors.js";
import { validatePropertyId } from "../../wyze.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";

export async function detailsCommand(device: string, opts: ClientFlags) {
  const client = createClient(opts);
  const details = await client.details(await client.resolveDevice(device));
  reporter(opts).result(details, [
    details.name, `Model ${details.model}`, `Firmware ${details.firmware ?? "unknown"}`,
    `Signal ${details.signalDbm === null ? "unknown" : `${details.signalDbm} dBm`}`,
    `Wi-Fi ${details.network ?? "unknown"}`,
    ...details.settings.map(({ pid, pvalue }) => `${pid}  ${pvalue ?? "unknown"}`),
  ].join("\n"));
}

export async function getPropertiesCommand(device: string, ids: string[], opts: ClientFlags) {
  ids.forEach(validatePropertyId);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  const properties = await client.properties(target, ids);
  reporter(opts).result({ device: target.device.id, properties }, properties.length
    ? properties.map(({ pid, pvalue }) => `${pid}  ${pvalue ?? "unknown"}`).join("\n")
    : "Wyze returned no matching properties.");
}

export async function setPropertyCommand(device: string, id: string, value: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  validatePropertyId(id);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  await deviceWrite(target.device, `Set ${id} on ${target.device.name}`, opts, () => client.setProperty(target, id, value));
}

export async function setPropertiesCommand(device: string, opts: WriteOptions & BodyOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const parsed = z.array(z.strictObject({ pid: z.string(), pvalue: z.union([z.string(), z.number(), z.boolean()]) })).min(1)
    .safeParse(await readJsonBody(opts));
  if (!parsed.success) throw new UsageError("Supply an array of properties with pid and pvalue fields.");
  const properties = parsed.data.map(({ pid, pvalue }) => {
    validatePropertyId(pid);
    return { pid, pvalue: String(pvalue) };
  });
  if (new Set(properties.map(({ pid }) => pid)).size !== properties.length) throw new UsageError("Use each property ID only once.");
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  await deviceWrite(target.device, `Set ${properties.length} properties on ${target.device.name}`, opts, () => client.setProperties(target, properties));
}
