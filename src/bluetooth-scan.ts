import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { ConfigError } from "./errors.js";

const exec = promisify(execFile);
const byte = z.string().regex(/^[a-f0-9]{2}$/);
const scanSchema = z.object({
  state: z.enum(["permission", "unavailable", "ready"]),
  advertisements: z.array(z.object({ mac: z.string().regex(/^[0-9a-f]{12}$/), mid: byte, pid: byte })),
});

export async function scanWyzeBluetooth(seconds: number) {
  if (process.platform !== "darwin") throw new ConfigError("The Wyze Bluetooth scan currently needs macOS.");
  const helper = fileURLToPath(new URL("../native/wyze-bluetooth.swift", import.meta.url));
  const out = await exec("swift", [helper, String(seconds)], { timeout: (seconds + 30) * 1000 }).catch(() => {
    throw new ConfigError("The Wyze Bluetooth scan could not start. Check Apple’s command-line tools.");
  });
  const data = parseScan(out.stdout);
  if (data.state === "permission") throw new ConfigError("Allow Bluetooth for your terminal in macOS System Settings to scan for Wyze plugs.");
  if (data.state === "unavailable") throw new ConfigError("macOS did not report an active Bluetooth adapter.");
  return data.advertisements;
}

function parseScan(text: string) {
  try {
    return scanSchema.parse(JSON.parse(text));
  } catch {
    throw new ConfigError("The Bluetooth helper returned an unexpected response.");
  }
}
