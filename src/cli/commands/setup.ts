import { listClassicSetupNetworks, pairClassic, requireClassicWifiAccess, selectClassicNetwork } from "../../classic-setup.js";
import { scanWyzeBluetooth } from "../../bluetooth-scan.js";
import { UsageError } from "../../errors.js";
import { promptSecret } from "../../login/prompt.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";

type Options = ClientFlags & GuardOptions & { scan?: boolean; bluetooth?: boolean; network?: string; setupNetwork?: string; wait?: string };

export async function setupCommand(opts: Options): Promise<void> {
  const r = reporter(opts);
  if (opts.bluetooth) {
    if (!opts.scan) throw new UsageError("Use --bluetooth with --scan to find a WLPP1CFH plug.");
    const seconds = Number(opts.wait ?? "5");
    if (!Number.isSafeInteger(seconds) || seconds < 2 || seconds > 30) throw new UsageError("Choose a Bluetooth scan time between 2 and 30 seconds.");
    const advertisements = await scanWyzeBluetooth(seconds);
    const { device_mid: mid, device_pid: pid } = await createClient(opts).bluetoothModel("WLPP1CFH");
    // The app accepts both firmware variants when either of these two IDs is returned.
    const permittedPids = ["08", "09"].includes(pid) ? ["08", "09"] : [pid];
    const devices = advertisements.filter((item) => item.mid === mid && permittedPids.includes(item.pid))
      .map(({ mac }) => ({ mac, model: "WLPP1CFH" }));
    r.result({ devices }, devices.map(({ mac }) => `WLPP1CFH  ${mac}`).join("\n") || "No WLPP1CFH plug was found in pairing mode.");
    return;
  }
  if (!opts.scan && !opts.dryRun) assertWritable(opts);
  const scan = await listClassicSetupNetworks();
  if (opts.scan) {
    r.result({ networks: scan.networks }, scan.networks.map((network) => network.ssid).join("\n") || "No WLPP1 setup network found.");
    return;
  }
  const network = opts.network;
  if (!network || Buffer.byteLength(network) > 32) {
    throw new UsageError("Pass the home Wi-Fi network name with --network (up to 32 bytes).");
  }
  const wait = opts.wait ?? "90";
  if (!/^\d+$/.test(wait) || Number(wait) < 5 || Number(wait) > 300) {
    throw new UsageError("--wait must be a whole number of seconds from 5 to 300.");
  }
  const target = selectClassicNetwork(scan, opts.setupNetwork);
  const summary = `Connect the plug at ${target.ssid} to ${network}`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const verifiedTarget = requireClassicWifiAccess(scan, target);
  const confirmation = await confirmDestructive(`${summary}?`, opts);
  if (!confirmation.confirmed) {
    const outcome = abortOutcome(confirmation.reason, "The plug setup did not start.");
    r.result(outcome, outcome.hint ?? outcome.summary);
    if (!outcome.ok) process.exitCode = 1;
    return;
  }
  let password = process.env.WYZE_WIFI_PASSWORD;
  if (!password && process.stdin.isTTY) password = await promptSecret("Wi-Fi password: ");
  if (!password || Buffer.byteLength(password) < 8 || Buffer.byteLength(password) > 63) {
    throw new UsageError("Supply the Wi-Fi password (8–63 bytes).", "Set WYZE_WIFI_PASSWORD for a terminal without prompts.");
  }
  const mac = await pairClassic(createClient(opts), scan, verifiedTarget, network, password, Number(wait));
  printDryRun(dryRunSummary(true, `Wyze confirmed plug ${mac} joined your account.`), false, r, { mac });
}
