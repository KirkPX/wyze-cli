import { z } from "zod";
import { ConfigError, UsageError } from "../../errors.js";
import { homeLocation, type WyzeHome } from "../../wyze.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";

function findHome(homes: WyzeHome[], id: string) {
  const match = homes.find((home) => home.id === id);
  if (match) return match;
  const matches = homes.filter((home) => home.name.toLowerCase() === id.toLowerCase());
  if (matches.length !== 1) throw new UsageError(matches.length ? "More than one home has that name. Use its ID." : "No Wyze home matches that name or ID.");
  return matches[0]!;
}

export async function homeListCommand(opts: ClientFlags) {
  const homes = (await createClient(opts).homes()).map(({ id, name, state, devices }) => ({ id, name, state, devices }));
  reporter(opts).result({ homes }, homes.map((home) => `${home.id}  ${home.name}  ${home.devices?.length ?? 0} devices`).join("\n") || "No Wyze homes found.");
}

type HomeAction = "create" | "rename" | "members" | "location" | "delete";
export async function homeChangeCommand(action: HomeAction, id: string, input: string | string[] | undefined, opts: WriteOptions & BodyOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const homes = await client.homes();
  const home = action === "create" ? null : findHome(homes, id);
  const updates: Partial<WyzeHome> = {};
  if (action === "create" || action === "rename") {
    const name = (action === "create" ? id : input as string).trim();
    if (!name || name.length > 25 || /[\u0000-\u001f\u007f]/.test(name)) throw new UsageError("Enter a Wyze home name of 1–25 characters.");
    if (homes.some((item) => item.id !== home?.id && item.name.toLowerCase() === name.toLowerCase())) throw new UsageError("A Wyze home already has that name.");
    updates.name = name;
  }
  if (action === "create" || action === "location") {
    const result = homeLocation.safeParse(await readJsonBody(opts));
    if (!result.success) throw new UsageError("Supply a home location JSON file with address1, city, state, zipcode, latitude and longitude.");
    updates.location = result.data;
  }
  if (action === "members") {
    const devices = input as string[];
    const targets = devices.length ? await client.resolveDevices(devices) : [];
    updates.devices = targets.map(({ wireId }) => wireId);
    if (new Set(updates.devices).size !== updates.devices.length) throw new UsageError("Choose each device once.");
  }
  const label = home?.name ?? updates.name ?? id;
  const message = action === "members" ? `Set the device list for ${label} to ${updates.devices!.length ? updates.devices!.join(", ") : "empty"}`
    : action === "rename" ? `Rename home ${label} to ${updates.name}`
    : action === "location" ? `Change the location of home ${label}`
    : `${action === "create" ? "Create" : "Delete"} home ${label}`;
  await deviceWrite({ id: home?.id ?? label }, message, opts, async () => {
    if (!home) {
      await client.changeHome("POST", { ...updates, state: "OCCUPIED", devices: [] });
      return;
    }
    const current = findHome(await client.homes(), home.id);
    if (JSON.stringify(current) !== JSON.stringify(home)) throw new UsageError("The home changed while you were confirming. Run the command again.");
    const body = Object.fromEntries(Object.entries({ ...home, ...updates }).filter(([, value]) => value != null));
    await client.changeHome(action === "delete" ? "DELETE" : "PUT", action === "delete" ? [body] : body);
  });
}

export async function roomCommand(action: "list" | "create" | "delete" | "assign", id: string, sensor: string | undefined, opts: WriteOptions) {
  if (action !== "list" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const rooms = await client.rooms();
  if (action === "list") {
    reporter(opts).result({ rooms }, rooms.map((room) => `${room.room_id}  ${room.room_name}`).join("\n") || "No Wyze Sense rooms found.");
    return;
  }
  if (action === "create") {
    const name = id.trim();
    if (!name || /[\u0000-\u001f\u007f]/.test(name)) throw new UsageError("Enter a Sense room name.");
    if (rooms.some((room) => room.room_name.toLowerCase() === name.toLowerCase())) throw new UsageError("A Sense room already has that name.");
    await deviceWrite({ id: name }, `Create Sense room ${name}`, opts, () => client.changeRoom(action, name));
    return;
  }
  const hits = rooms.filter((room) => room.room_id === id || room.room_name.toLowerCase() === id.toLowerCase());
  if (hits.length !== 1) throw new UsageError(hits.length ? "More than one Sense room matches. Use its ID." : "No Sense room matches that name or ID.");
  const room = hits[0]!;
  if (action === "delete") {
    await deviceWrite({ id: room.room_id }, `Delete Sense room ${room.room_name}`, opts, () => client.changeRoom(action, room.room_id));
    return;
  }
  const target = await client.resolveDevice(sensor!);
  if (!/^TH3U$/i.test(target.device.model)) throw new UsageError("Choose a Wyze Sense Climate Sensor (TH3U).");
  await deviceWrite(target.device, `Assign ${target.device.name} to ${room.room_name}`, opts, () => client.changeRoom(action, room.room_id, target));
}

export async function shareListCommand(action: "list" | "inbox", opts: ClientFlags) {
  const client = createClient(opts);
  reporter(opts).result(action === "list" ? await client.sharingAccounts() : { invitations: await client.sharingInbox() });
}

export async function shareDeviceCommand(action: "add" | "invite" | "revoke", id: string, user: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const recipient = user.trim();
  if (!recipient || /\s/.test(recipient) || (action === "invite" && !z.email().safeParse(recipient).success)) {
    throw new UsageError(action === "invite" ? "Enter the recipient’s email address." : "Enter a Wyze user name from the sharing list.");
  }
  const client = createClient(opts);
  const target = await client.resolveDevice(id);
  const message = action === "revoke" ? `Remove ${recipient}’s access to ${target.device.name}` : `Share ${target.device.name} with ${recipient}`;
  await deviceWrite(target.device, message, opts, () => client.changeSharing(target, action, recipient));
}

export async function shareAnswerCommand(action: "accept" | "decline" | "cancel", id: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new UsageError("Enter a valid numeric invitation ID.");
  const client = createClient(opts);
  await deviceWrite({ id }, `${action[0]!.toUpperCase() + action.slice(1)} Wyze invitation ${id}`, opts,
    () => client.answerShare(Number(id), action));
}

export async function monitoringCommand(action: "list" | "status" | "home" | "away" | "disarm" | "cancel-alarm", opts: WriteOptions & { system?: string }) {
  const isWrite = action !== "list" && action !== "status";
  if (isWrite && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const systems = await client.monitoringSystems();
  if (action === "list") {
    reporter(opts).result({ systems }, systems.join("\n") || "No Wyze monitoring systems found.");
    return;
  }
  const id = opts.system ?? (systems.length === 1 ? systems[0] : undefined);
  if (!id || !systems.includes(id)) {
    throw new UsageError(systems.length ? "Choose a system ID from `wyze monitoring list` and pass it with --system." : "No Wyze monitoring systems found.");
  }
  if (action === "status") {
    const mode = await client.monitoringStatus(id);
    reporter(opts).result({ system: id, mode }, `Wyze monitoring is set to ${mode}.`);
    return;
  }
  const message = action === "cancel-alarm" ? `Cancel the active alarm on monitoring system ${id}`
    : `Set monitoring system ${id} to ${action}`;
  await deviceWrite({ id }, message, opts, () => client.changeMonitoring(id, action));
}

const firmwareVersion = z.object({
  id: z.number().int().positive(), firmware_ver: z.string(), description: z.string().nullish(),
  from_official: z.boolean().nullish(), is_mandatory: z.boolean().nullish(),
});
const artifactUrl = z.url().refine((value) => {
  const url = URL.parse(value);
  return Boolean(url && url.protocol === "https:" && !url.port && !url.username && !url.password &&
    /(?:^|\.)(?:wyzecam\.com|wyze\.com|amazonaws\.com|cloudfront\.net)$/i.test(url.hostname));
});
const firmwareHash = z.string().regex(/^[a-f0-9]{32}$/i);
const firmwareArtifact = z.object({
  firmware_ver: z.string(), device_model: z.string(), firmware_md5: firmwareHash, firmware_url: artifactUrl,
  bootloader_md5: z.union([firmwareHash, z.literal("")]).optional(),
  bootloader_url: z.union([artifactUrl, z.literal("")]).optional(),
  resource_md5: z.union([firmwareHash, z.literal("")]).optional(),
  resource_url: z.union([artifactUrl, z.literal("")]).optional(),
});

export async function firmwareCommand(action: "current" | "check" | "status" | "update", id: string, version: string | undefined, opts: WriteOptions) {
  if (action === "update" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(id);
  const base = "/app/v2/upgrade";
  const isVacuum = target.device.model === "JA_RO2";
  const service = isVacuum ? "vacuumFirmware" : "firmware";
  if (action === "check" || action === "update") {
    if (action === "update" && !isVacuum) throw new UsageError("Firmware installation supports the Wyze Robot Vacuum (JA_RO2).");
    const details = await client.metadata(target);
    const current = details.firmware_ver ?? target.device.firmware;
    if (!current) throw new ConfigError("Wyze did not return the device’s current firmware version.");
    const available = await client.signedData(service, `${base}/get_upgrade_firmware_ex`, {
      method: "POST", body: {
        device_id: target.wireId, device_model: target.device.model, current_ver: current,
        hardware_ver: details.hardware_ver ?? "", testcode: "",
      },
    });
    const result = z.array(firmwareVersion).safeParse(available ?? []);
    if (!result.success) throw new ConfigError("Wyze returned an unexpected firmware list.");
    if (action === "check") {
      reporter(opts).result({ device: target.device.id, current, updates: result.data });
      return;
    }
    const selected = result.data.filter((item) => item.firmware_ver === version && item.from_official === true && item.firmware_ver !== current);
    if (selected.length !== 1) throw new UsageError("Choose a unique official update version from `wyze firmware check`.");
    await deviceWrite(target.device, `Start the firmware update on ${target.device.name} from ${current} to ${version}`, opts, async () => {
      const pkg = firmwareArtifact.safeParse(await client.signedData(service, `${base}/get_firmware_detail`, {
        method: "POST", body: { id: String(selected[0]!.id), device_id: target.wireId, current_ver: current, hardware_ver: details.hardware_ver ?? "" },
      }));
      if (!pkg.success || pkg.data.firmware_ver !== version || pkg.data.device_model !== target.device.model ||
          Boolean(pkg.data.resource_url) !== Boolean(pkg.data.resource_md5) ||
          Boolean(pkg.data.bootloader_url) !== Boolean(pkg.data.bootloader_md5)) {
        throw new ConfigError("Wyze did not return a complete firmware package for this device and version.");
      }
      const params = Object.fromEntries(Object.entries(pkg.data).filter(([key, value]) => key !== "device_model" && Boolean(value)));
      await client.signedData("venus", "/plugin/venus/set_iot_action", {
        method: "POST", body: { did: target.wireId, model: target.device.model, is_sub_device: 0, cmd: "upgrade", params },
      });
    }, "Wyze accepted the firmware update. Use firmware status to check its progress.");
    return;
  }
  const result = action === "current"
    ? z.object({ firmwareVersion: z.string(), status: z.string().nullish() }).safeParse(await client.signedData(service, `${base}/firmware_version`, {
      method: "GET", params: { deviceId: target.wireId },
    }))
    : z.object({ status: z.string(), description: z.string().nullish(), update_time: z.number().nullish() }).nullish().safeParse(await client.signedData(service, `${base}/get_upgrade_status`, {
      method: "GET", params: { device_id: target.wireId, firmware_ver: version! },
    }));
  if (!result.success) throw new ConfigError("Wyze returned an unexpected firmware status.");
  reporter(opts).result({ device: target.device.id, firmware: result.data ?? null },
    result.data == null ? "Wyze has no update status for this firmware version." : undefined);
}
