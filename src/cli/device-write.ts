import type { Device } from "../wyze.js";
import type { ClientFlags } from "./client-helpers.js";
import { abortOutcome, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "./guardrails.js";
import { reporter } from "./output.js";

export type WriteOptions = ClientFlags & GuardOptions;

export async function deviceWrite(
  device: Pick<Device, "id">,
  message: string,
  opts: WriteOptions,
  write: () => Promise<void>,
  success = "Wyze accepted the change."
) {
  const r = reporter(opts);
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, message), true, r, { device: device.id });
    return;
  }
  const confirmation = await confirmDestructive(`${message}?`, opts);
  if (!confirmation.confirmed) {
    const outcome = abortOutcome(confirmation.reason, "Device setting unchanged.");
    r.result(outcome, outcome.hint ?? outcome.summary);
    if (!outcome.ok) process.exitCode = 1;
    return;
  }
  await write();
  printDryRun(dryRunSummary(true, success), false, r, { device: device.id });
}
