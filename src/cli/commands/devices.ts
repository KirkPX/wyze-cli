import { selectDevice, type Device } from "../../wyze.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";

export function formatDevice(device: Device): string {
  return [device.name, device.id, device.model, device.type, device.cloud, device.power].filter(Boolean).join("  ");
}

export async function devicesCommand(opts: ClientFlags & { type?: string }) {
  const all = await createClient(opts).listDevices();
  const type = opts.type?.trim().toLowerCase();
  const devices = type ? all.filter((device) => device.type.toLowerCase() === type) : all;
  reporter(opts).result({ devices }, devices.map(formatDevice).join("\n") || "No Wyze devices found.");
}

export async function statusCommand(id: string, opts: ClientFlags) {
  const device = selectDevice(await createClient(opts).listDevices(), id);
  reporter(opts).result(device, formatDevice(device));
}

export async function powerCommand(id: string, power: "on" | "off", opts: ClientFlags & GuardOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const r = reporter(opts);
  let changed: Device | undefined;
  await createClient(opts).setPower(id, power, async (device) => {
    if (!opts.dryRun) {
      const confirm = await confirmDestructive(`Turn ${power} ${device.name} (${device.id})?`, opts);
      if (!confirm.confirmed) {
        const outcome = abortOutcome(confirm.reason, "Power setting unchanged.");
        r.result(outcome, outcome.hint ?? outcome.summary);
        if (!outcome.ok) process.exitCode = 1;
        return false;
      }
    }
    changed = device;
    return !opts.dryRun;
  });
  if (changed) {
    const summary = opts.dryRun ? `Would send ${power} to ${changed.name}.` : `Wyze accepted the request to turn ${power} ${changed.name}.`;
    printDryRun(dryRunSummary(true, summary), Boolean(opts.dryRun), r, { device: changed.id, requestedPower: power });
  }
}
