import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ConfigError, NetworkError, TimeoutError, UsageError } from "./errors.js";

// The stock WLPP1 setup protocol applies this fixed mask before Base64 encoding.
const passwordMask = Buffer.from("Wfb86GZX82JbwzWkkPZBzkwgqtpswmlqqytjfrfxjzccjsyyaylbbdmzspxymdwzhnjyzllbhwpytmzxzjyxfwyhsmgjfnnlxjflwnljchzqcydswdcdswdchlkjyxgs");
const setupName = /^wyze_smartplug_ap(?:[a-f0-9]{4}|[-_].*)?$/i;
const setupPort = 10000;
const wifiSchema = z.object({
  interface: z.string().min(1),
  ssid: z.string().optional(),
  bssid: z.string().optional(),
  networks: z.array(z.object({ ssid: z.string(), bssid: z.string().nullish().transform((value) => value ?? null) })),
});
type WifiStatus = z.infer<typeof wifiSchema>;
type SetupNetwork = WifiStatus["networks"][number];
type WifiRequest = { action: "scan" | "join" | "status"; ssid?: string; bssid?: string; password?: string };
type SetupTransport = {
  wifi: (request: WifiRequest) => Promise<WifiStatus>;
  ipv4: typeof ipv4;
  send: typeof sendSetupPacket;
  pause: (ms: number) => Promise<void>;
};

type ClassicCloud = {
  startPlugSetup: () => Promise<string>;
  checkPlugSetup: (bindingToken: string) => Promise<{ binding_result: number; device_mac?: string | null }>;
};

export async function listClassicSetupNetworks() {
  const scanned = await wifi({ action: "scan" });
  return { ...scanned, networks: scanned.networks.filter(({ ssid }) => setupName.test(ssid)) };
}

export function selectClassicNetwork(scanned: WifiStatus, wanted?: string) {
  const matches = scanned.networks.filter(({ ssid }) => setupName.test(ssid) && (!wanted || wanted === ssid));
  if (matches.length === 1) return matches[0]!;
  if (!matches.length) throw new ConfigError("No WLPP1 setup network is visible.", "Check that the plug is flashing blue and within Wi-Fi range.");
  throw new UsageError("More than one WLPP1 setup network is visible.", "Run `wyze setup --scan`, then choose the exact name with --setup-network.");
}

export function requireClassicWifiAccess(scanned: WifiStatus, target: SetupNetwork) {
  if (!scanned.ssid || !target.bssid) {
    throw new ConfigError("macOS hid the Wi-Fi details needed to verify the plug and restore your connection.",
      "Allow Location Services for the app running Wyze, then retry setup.");
  }
  return { ...target, bssid: target.bssid };
}

export async function pairClassic(
  cloud: ClassicCloud,
  scanned: WifiStatus,
  target: ReturnType<typeof requireClassicWifiAccess>,
  ssid: string,
  password: string,
  waitSeconds: number,
  transport: SetupTransport = { wifi, ipv4, send: sendSetupPacket, pause: sleep }
): Promise<string> {
  if (scanned.ssid !== ssid) {
    throw new ConfigError("Connect this Mac to the Wi-Fi network the plug should join before running setup.");
  }
  const originalAddress = transport.ipv4(scanned.interface)?.address;
  const token = await cloud.startPlugSetup();
  const packet = buildClassicSetupPacket(token, ssid, password);
  try {
    await transport.wifi({ action: "join", ...target });
    const connection = await transport.wifi({ action: "status" });
    if (connection.ssid !== target.ssid || connection.bssid !== target.bssid) {
      throw new ConfigError("The Mac did not join the selected Wyze setup network.");
    }
    await transport.send(connection.interface, originalAddress, packet);
  } finally {
    try {
      const current = await transport.wifi({ action: "status" }).catch(() => null);
      if (current?.ssid !== ssid) await transport.wifi({ action: "join", ssid, password });
    } catch {
      throw new ConfigError("The Mac could not rejoin the original Wi-Fi network.", "Reconnect this Mac before checking `wyze devices`.");
    }
  }

  const deadline = Date.now() + waitSeconds * 1000;
  do {
    // macOS needs time to accept an address after the network switch.
    await transport.pause(2000);
    let result;
    try {
      result = await cloud.checkPlugSetup(token);
    } catch (error) {
      if (Date.now() >= deadline || !(error instanceof NetworkError || error instanceof TimeoutError)) throw error;
      continue;
    }
    if (result.binding_result === 1) {
      const mac = result.device_mac?.replace(/[:-]/g, "");
      if (!mac || !/^[a-f0-9]{12}$/i.test(mac)) throw new ConfigError("Wyze reported success without a valid plug MAC address.");
      return mac.toLowerCase().match(/../g)!.join(":");
    }
  } while (Date.now() < deadline);
  throw new ConfigError("Wyze did not confirm the plug joined your account.", "Run `wyze devices` before retrying setup.");
}

export function buildClassicSetupPacket(token: string, ssid: string, password: string): Buffer {
  const withinByte = (value: string) => {
    const data = Buffer.from(value);
    if (data.length > 255) throw new ConfigError("Wyze returned a setup value that is too long.");
    return Buffer.concat([Buffer.of(data.length), data]);
  };
  const longField = (value: string) => {
    const data = Buffer.from(value);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(data.length);
    return Buffer.concat([length, data]);
  };
  const masked = Buffer.from(password);
  for (let i = 0; i < masked.length; i++) {
    const value = masked[i]! ^ passwordMask[i % passwordMask.length]!;
    if (value) masked[i] = value;
  }
  const country = (new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).region ?? "US").toUpperCase();
  const offset = Math.trunc(-new Date().getTimezoneOffset() / 60);
  const body = Buffer.concat([
    withinByte(token), longField(Buffer.from(ssid).toString("base64")), longField(masked.toString("base64")),
    withinByte(String(offset)), withinByte(country),
  ]);
  const header = Buffer.alloc(16);
  header.write("HL", 0, "ascii");
  header.writeUInt16LE(5, 2);
  header.writeUInt16LE(106, 4);
  header.writeUInt16LE(body.length, 6);
  return Buffer.concat([header, body]);
}

function ipv4(name: string) {
  return networkInterfaces()[name]?.find((addr) => addr.family === "IPv4" && !addr.internal && !addr.address.startsWith("169.254."));
}

async function sendSetupPacket(name: string, previous: string | undefined, packet: Buffer) {
  let address = ipv4(name);
  for (let attempt = 0; attempt < 30 && (!address || address.address === previous); attempt++) {
    await sleep(500);
    address = ipv4(name);
  }
  if (!address || address.address === previous) throw new ConfigError("The plug's setup network did not give the Mac a new IPv4 address.");
  const connectedAddress = address.address;
  const broadcast = connectedAddress.split(".").map((part, i) =>
    Number(part) | (255 ^ Number(address.netmask.split(".")[i]))
  ).join(".");
  const sender = createSocket("udp4");
  try {
    await new Promise<void>((resolve, reject) => {
      sender.once("error", reject);
      sender.bind(setupPort + 1, connectedAddress, resolve);
    });
    sender.setBroadcast(true);
    for (let i = 0; i < 15; i++) {
      try {
        await new Promise<void>((resolve, reject) => {
          sender.send(packet, setupPort, broadcast, (error) => error ? reject(error) : resolve());
        });
      } catch (error) {
        // A plug that accepted a packet can switch its own Wi-Fi off immediately.
        if (i === 0) throw error;
        break;
      }
      if (i < 14) await sleep(300);
    }
  } finally {
    sender.close();
  }
}

async function wifi(request: WifiRequest): Promise<WifiStatus> {
  if (process.platform !== "darwin") {
    throw new ConfigError("The WLPP1 setup command currently needs macOS for Wi-Fi switching.");
  }
  const filename = fileURLToPath(new URL("../native/wyze-wifi.swift", import.meta.url));
  const raw = await new Promise<string>((resolve, reject) => {
    const child = spawn("swift", [filename], { stdio: ["pipe", "pipe", "ignore"], timeout: 30_000 });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
    child.stdin.on("error", () => {});
    child.on("error", () => reject(new ConfigError("Wyze setup needs the Swift command installed with Apple's Command Line Tools.")));
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new ConfigError("macOS could not complete the Wyze Wi-Fi setup step."));
    });
    child.stdin.end(JSON.stringify(request));
  });
  try {
    return wifiSchema.parse(JSON.parse(raw));
  } catch {
    throw new ConfigError("The macOS Wi-Fi helper returned an unexpected response.");
  }
}
