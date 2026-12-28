import { UsageError } from "../../errors.js";
import { isMeshLight, type Device } from "../../wyze.js";
import { createClient } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";
import { findGroup } from "./admin.js";

const settings = ["brightness", "white", "color", "sun-match"] as const;
type LightSetting = (typeof settings)[number];
const stripModels = ["HL_LSL", "HL_LSLP"];

function lightSetting(input: string): LightSetting {
  const found = settings.find((name) => name === input);
  if (!found) throw new UsageError("Choose brightness, white, color, or sun-match.");
  return found;
}

function integer(input: string, low: number, high: number, option: string) {
  if (!/^\d+$/.test(input) || Number(input) < low || Number(input) > high) {
    throw new UsageError(`Enter a whole number from ${low} to ${high} for ${option}.`);
  }
  return String(Number(input));
}

function lightProperties(setting: LightSetting, value: string, device: Device) {
  if (!isMeshLight(device) && !["light", "bulb"].includes(device.type.toLowerCase())) throw new UsageError(`${device.name} is not a Wyze light.`);
  const strip = device.type.toLowerCase() === "lightstrip" || stripModels.includes(device.model.toUpperCase());
  switch (setting) {
    case "brightness":
      return [{ pid: "P1501", pvalue: integer(value, 0, 100, "brightness") }];
    case "white":
      return [
        { pid: "P1502", pvalue: integer(value, 1800, 6500, "white temperature") },
        ...(strip ? [{ pid: "P1508", pvalue: "2" }] : []),
      ];
    case "color": {
      const color = value.replace(/^#/, "").toUpperCase();
      if (!/^[0-9A-F]{6}$/.test(color)) throw new UsageError("Enter six hexadecimal digits for the colour, such as FF8800.");
      if (!isMeshLight(device)) throw new UsageError(`${device.name} does not report colour support.`);
      return [{ pid: "P1507", pvalue: color }, ...(strip ? [{ pid: "P1508", pvalue: "1" }] : [])];
    }
    case "sun-match":
      if (value !== "on" && value !== "off") throw new UsageError("Choose on or off for Sun Match.");
      return [{ pid: "P1528", pvalue: value === "on" ? "1" : "0" }];
  }
}

const effects = ["shadow", "leap", "flicker", "marquee", "color-focus", "water", "sea-wave", "shooting-star", "starlight"];
const directions = ["left", "dispersive", "gathered"];
const effectProperties = ["P1508", "P1516", "P1522", "P1523", "P1524", "P1525", "P1526", "P1532", "P1535", "P1536"];
type EffectOptions = WriteOptions & {
  direction?: string; speed?: string; sensitivity?: string; palette?: string; music?: boolean; autoColor?: boolean;
};

export async function lightEffectCommand(id: string, effect: string | undefined, opts: EffectOptions) {
  if (effect && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(id);
  if (!stripModels.includes(target.device.model.toUpperCase())) throw new UsageError("Choose a Wyze Light Strip or Light Strip Pro.");
  if (!effect) {
    const properties = await client.properties(target, effectProperties);
    reporter(opts).result({ device: target.device.id, properties },
      properties.map(({ pid, pvalue }) => `${pid}  ${pvalue ?? "unknown"}`).join("\n") || "Wyze returned no effect settings.");
    return;
  }
  const model = effects.indexOf(effect) + 1;
  if (model === 0) throw new UsageError(`Choose a light strip effect: ${effects.join(", ")}.`);
  const direction = opts.direction === undefined ? undefined : directions.indexOf(opts.direction);
  if (direction !== undefined && (direction < 0 || model < 4)) {
    throw new UsageError("Choose left, dispersive, or gathered for a directional effect.");
  }
  const palette = (opts.palette ?? "2961AF,B5267A,91FF6A").split(",").map((color) => color.trim().replace(/^#/, "").toUpperCase());
  if (palette.some((color) => !/^[0-9A-F]{6}$/.test(color))) throw new UsageError("Enter comma-separated six-digit colours for the palette.");
  const settings = [
    { pid: "P1522", pvalue: String(model) },
    { pid: "P1535", pvalue: opts.music ? "1" : "0" },
    { pid: "P1536", pvalue: integer(opts.speed ?? "8", 1, 10, "speed") },
    { pid: "P1524", pvalue: integer(opts.sensitivity ?? "100", 0, 100, "sensitivity") },
    { pid: "P1516", pvalue: "0" },
    { pid: "P1525", pvalue: opts.autoColor ? "1" : "0" },
    { pid: "P1526", pvalue: palette.join(",") },
    ...(direction === undefined ? [] : [{ pid: "P1523", pvalue: String(direction) }]),
    { pid: "P1508", pvalue: "3" },
  ];
  await deviceWrite(target.device, `Set ${target.device.name} to ${effect}${opts.music ? " with Music Mode" : ""}`, opts,
    () => client.setLightProperties([target], settings));
}

export async function lightCommand(id: string, key: string, value: string, groupMode: boolean, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const setting = lightSetting(key);
  const client = createClient(opts);
  if (!groupMode) {
    const target = await client.resolveDevice(id);
    const properties = lightProperties(setting, value, target.device);
    await deviceWrite(target.device, `Set ${target.device.name} ${setting} to ${value}`, opts, () => client.setLightProperties([target], properties));
    return;
  }

  const group = findGroup(await client.groups(), id);
  if (!group.device_list.length) throw new UsageError("This group has no lights.");
  const devices = await client.resolveDevices(group.device_list.map((member) => member.device_mac));
  const batches = new Map<string, { properties: ReturnType<typeof lightProperties>; devices: typeof devices }>();
  for (const device of devices) {
    const properties = lightProperties(setting, value, device.device);
    const key = JSON.stringify(properties);
    const batch = batches.get(key) ?? { properties, devices: [] };
    batch.devices.push(device);
    batches.set(key, batch);
  }
  await deviceWrite({ id: String(group.group_id) }, `Set ${group.group_name} ${setting} to ${value} on ${devices.length} lights`, opts, async () => {
    for (const batch of batches.values()) await client.setLightProperties(batch.devices, batch.properties);
  });
}

export async function groupPowerCommand(id: string, state: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  if (state !== "on" && state !== "off") throw new UsageError("Choose on or off.");
  const client = createClient(opts);
  const group = findGroup(await client.groups(), id);
  if (!group.device_list.length) throw new UsageError("This group has no devices.");
  await deviceWrite({ id: String(group.group_id) }, `Turn ${group.group_name} ${state}`, opts, () => client.groupPower(group, state));
}

type SceneAction = "list" | "apply" | "create" | "replace" | "delete";
export async function lightSceneCommand(action: SceneAction, device: string, value: string | undefined, name: string | undefined, opts: WriteOptions) {
  if (action !== "list" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  if (!isMeshLight(target.device)) throw new UsageError("Choose a Wyze color bulb or light strip.");
  const scenes = await client.lightScenes(target);
  if (action === "list") {
    const labels = [...scenes.presets.map((scene) => [scene.scene_id, scene.scene_name]), ...scenes.saved.map((scene) => [scene.scene_id, scene.nickname])];
    reporter(opts).result({ device: target.device.id, ...scenes }, labels.map(([id, label]) => `${id}  ${label}`).join("\n") || "No light scenes found.");
    return;
  }
  if (action === "create") {
    const nickname = sceneName(value!);
    if (scenes.saved.some((entry) => entry.nickname.toLowerCase() === nickname.toLowerCase())) throw new UsageError("This light already has a scene with that name.");
    await deviceWrite(target.device, `Save the current light settings as ${nickname}`, opts, () => client.changeLightScene(target, action, nickname));
    return;
  }
  const preset = action === "apply" ? scenes.presets.find((scene) => scene.scene_id === value) : undefined;
  const saved = scenes.saved.find((scene) => scene.scene_id === value);
  if ((!preset && !saved) || (preset && saved)) throw new UsageError("Choose a unique scene ID from `wyze light-scenes list <device>`.");
  if (action === "apply") {
    const properties = preset?.scene_property_list[0]?.property_list ?? saved?.device_property_list.find((row) => row.device_mac === target.wireId)?.property_list;
    if (!properties?.length) throw new UsageError("This scene has no settings for the selected light.");
    await deviceWrite(target.device, `Apply scene ${preset?.scene_name ?? saved?.nickname} to ${target.device.name}`, opts,
      () => client.setLightProperties([target], properties));
    return;
  }
  const nickname = action === "replace" ? sceneName(name ?? saved!.nickname) : saved!.nickname;
  const description = action === "replace" ? `Replace scene ${saved!.nickname} with the light’s current settings` : `Delete scene ${saved!.nickname}`;
  await deviceWrite(target.device, description, opts, () => client.changeLightScene(target, action, nickname, saved!.scene_id));
}

function sceneName(value: string) {
  const name = value.trim();
  if (!name || /[\u0000-\u001f\u007f]/.test(name)) throw new UsageError("Enter a light scene name.");
  return name;
}
