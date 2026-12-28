import { downloadMedia } from "../../download-media.js";
import { saveLiveMedia } from "../../camera-capture.js";
import { UsageError } from "../../errors.js";
import type { DeviceTarget } from "../../wyze.js";
import { createClient } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";

const cameraProperties: Record<string, string> = {
  motion: "P1001", recording: "P1047", notifications: "P1", sound: "P1048", light: "P1056",
};
function camera(target: DeviceTarget) {
  if (target.device.type.toLowerCase() !== "camera") throw new UsageError("Choose a Wyze camera.");
  return target;
}

export async function cameraCommand(id: string, setting: string, state: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  if (state !== "on" && state !== "off") throw new UsageError("Choose on or off for the camera setting.");
  const pid = Object.hasOwn(cameraProperties, setting) ? cameraProperties[setting] : undefined;
  if (!pid && setting !== "power" && setting !== "siren") {
    throw new UsageError("Choose power, motion, recording, notifications, sound, light, or siren.");
  }
  const client = createClient(opts);
  const target = camera(await client.resolveDevice(id));
  await deviceWrite(target.device, `Turn ${target.device.name} ${setting} ${state}`, opts, async () => {
    if (pid) await client.setProperty(target, pid, state === "on" ? "1" : setting === "light" ? "2" : "0");
    else await client.runDeviceAction(target, `${setting}_${state}`);
  });
}

export async function thumbnailCommand(id: string, output: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = camera(await client.resolveDevice(id));
  const url = target.thumbnailUrl;
  if (!url) throw new UsageError("Wyze did not provide a recent thumbnail for this camera.");
  await deviceWrite(target.device, `Save the latest thumbnail for ${target.device.name} to ${output}`, opts, () => downloadMedia(url, output), `Saved thumbnail to ${output}.`);
}

type CaptureOptions = WriteOptions & { relay?: boolean; substream?: boolean; timeout?: string; seconds?: string };
export async function captureCommand(id: string, output: string, opts: CaptureOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const timeout = Number(opts.timeout ?? "25");
  if (!Number.isSafeInteger(timeout) || timeout < 5 || timeout > 120) throw new UsageError("Choose a whole-number timeout between 5 and 120 seconds.");
  const seconds = opts.seconds === undefined ? undefined : Number(opts.seconds);
  if (seconds !== undefined && (!Number.isSafeInteger(seconds) || seconds < 2 || seconds > 3600)) throw new UsageError("Choose a recording length from 2 to 3600 seconds.");
  const client = createClient(opts);
  const target = camera(await client.resolveDevice(id));
  const noun = seconds ? "video" : "snapshot";
  await deviceWrite(target.device, `Save a live ${noun} from ${target.device.name} to ${output}`, opts,
    () => saveLiveMedia(() => client.cameraStream(target, Boolean(opts.substream)), output, {
      relay: Boolean(opts.relay), timeoutMs: timeout * 1000, seconds,
    }),
    `Saved live ${noun} to ${output}.`);
}

export async function garageCommand(id: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = camera(await client.resolveDevice(id));
  await deviceWrite(target.device, `Trigger the garage door attached to ${target.device.name}`, opts, () => client.runDeviceAction(target, "garage_door_trigger"));
}
