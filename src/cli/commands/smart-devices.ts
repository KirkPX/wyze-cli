import { z } from "zod";
import { ConfigError, UsageError } from "../../errors.js";
import { usageRange } from "../../plug-usage.js";
import type { DeviceTarget } from "../../wyze.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";

type Client = ReturnType<typeof createClient>;
const record = z.record(z.string(), z.json());
const scheduleEntry = z.object({
  hsp: z.string().regex(/^\d{1,3}$/), csp: z.string().regex(/^\d{1,3}$/),
  name: z.string().min(1), time: z.string().min(1),
});
const scheduleSchema = z.record(z.enum(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]), z.array(scheduleEntry));
function checked<T>(schema: z.ZodType<T>, value: unknown, operation: string) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ConfigError(`Wyze returned an unexpected ${operation} reply.`);
  return parsed.data;
}

function requireModel(target: DeviceTarget, type: string, model: RegExp) {
  if (!model.test(target.device.model) && target.device.type.toLowerCase() !== type) {
    throw new UsageError(`Choose a Wyze ${type} for this command.`);
  }
  return target;
}

export async function sensorCommand(id: string, opts: ClientFlags) {
  const client = createClient(opts);
  const target = requireModel(await client.resolveDevice(id), "sensor", /^(DWS|PIR|TH|CO_TH|WS)[A-Z0-9_]+/i);
  const readings = /^CO_TH/i.test(target.device.model)
    ? await iotProperties(client, target, "earth", ["temperature", "humidity", "temperature_unit", "battery"])
    : await client.sensorState(target);
  reporter(opts).result({ device: target.device.id, readings });
}

const switchSettings = {
  power: "switch-power", smart: "switch-iot", led: "led_state", vacation: "vacation_mode",
} as const;
const switchKeys = [...Object.values(switchSettings), "iot_state", "single_press_type", "double_press_type", "triple_press_type", "long_press_type", "palm-state", "timer_action"];
const thermostatKeys = ["temperature", "humidity", "mode_sys", "fan_mode", "heat_sp", "cool_sp", "temp_unit", "working_state", "current_scenario", "kid_lock", "protect_time", "device_hold", "device_hold_time", "save_comfort_balance"];

async function iotProperties(client: Client, target: DeviceTarget, service: "sirius" | "earth", keys: string[]) {
  const response = await client.signedData(service, `/plugin/${service}/get_iot_prop`, {
    method: "GET", params: { did: target.wireId, keys: keys.join(",") },
  });
  const { props } = checked(z.object({ props: record }), response, "device properties");
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(props, key)).map((key) => [key, props[key]]));
}

async function setIot(client: Client, target: DeviceTarget, service: "earth" | "sirius", props: Record<string, string | number | boolean>) {
  await client.signedData(service, `/plugin/${service}/set_iot_prop_by_topic`, {
    method: "POST", body: { did: target.wireId, model: target.device.model, is_sub_device: 0, props },
  });
}

export async function switchCommand(id: string, setting: string | undefined, value: string | undefined, opts: WriteOptions) {
  if (setting && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = requireModel(await client.resolveDevice(id), "switch", /^LD_SS1$/i);
  if (!setting) {
    reporter(opts).result({ device: target.device.id, settings: await iotProperties(client, target, "sirius", switchKeys) });
    return;
  }
  if (!Object.hasOwn(switchSettings, setting)) throw new UsageError("Choose power, smart, led, or vacation.");
  if (value !== "on" && value !== "off") throw new UsageError("Choose on or off.");
  const prop = switchSettings[setting as keyof typeof switchSettings];
  const enabled = value === "on";
  const wire = prop === "vacation_mode" ? (enabled ? 0 : 1) : enabled;
  await deviceWrite(target.device, `Turn ${setting} ${value} on ${target.device.name}`, opts,
    () => setIot(client, target, "sirius", { [prop]: wire }));
}

type ThermostatOptions = WriteOptions & { unit?: string; heat?: string; cool?: string };
const thermostatModes = {
  mode: { key: "mode_sys", values: ["off", "auto", "heat", "cool"] },
  fan: { key: "fan_mode", values: ["auto", "on", "circ"] },
  preset: { key: "current_scenario", values: ["away", "home", "sleep"] },
  comfort: { key: "save_comfort_balance", values: ["1", "2", "3", "4", "5"] },
};
export async function thermostatCommand(id: string, action: string, value: string | undefined, opts: ThermostatOptions) {
  if (action !== "status" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = requireModel(await client.resolveDevice(id), "thermostat", /^CO_EA1$/i);
  if (action === "status") {
    reporter(opts).result({ device: target.device.id, settings: await iotProperties(client, target, "earth", thermostatKeys) });
    return;
  }
  let next: Record<string, string>;
  let description: string;
  if (action === "temperature") {
    const properties = await iotProperties(client, target, "earth", ["temp_unit"]);
    const unit = opts.unit;
    if ((unit !== "F" && unit !== "C") || properties.temp_unit !== unit) {
      throw new UsageError("Pass --unit F or --unit C to match the thermostat’s current temperature unit.");
    }
    if (!opts.heat || !opts.cool || !/^\d{1,3}$/.test(opts.heat) || !/^\d{1,3}$/.test(opts.cool) ||
        Number(opts.heat) >= Number(opts.cool) || Number(opts.heat) < (unit === "F" ? 50 : 10) ||
        Number(opts.cool) > (unit === "F" ? 90 : 32)) {
      throw new UsageError("Pass whole-number heating and cooling setpoints with heat below cool.");
    }
    next = { heat_sp: opts.heat, cool_sp: opts.cool };
    description = `Set ${target.device.name} heat to ${opts.heat} °${unit} and cool to ${opts.cool} °${unit}`;
  } else if (action === "lock-controls") {
    if (value !== "on" && value !== "off") throw new UsageError("Choose on or off.");
    next = { kid_lock: value === "on" ? "1" : "0" };
    description = `Turn the physical controls lock ${value} on ${target.device.name}`;
  } else if (action === "hold") {
    if (value === "clear") {
      next = { asw_hold: "0", device_hold: "0", device_hold_time: "0" };
      description = `Clear the temperature hold on ${target.device.name}`;
    } else {
      const expiration = value && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
      if (!Number.isFinite(expiration) || expiration <= Date.now()) {
        throw new UsageError("Set hold to clear or use a future timestamp with a time zone.");
      }
      next = { device_hold: "1", device_hold_time: String(Math.floor(expiration / 1000)) };
      description = `Hold the temperature on ${target.device.name} until ${new Date(expiration).toISOString()}`;
    }
  } else {
    const mode = Object.hasOwn(thermostatModes, action) ? thermostatModes[action as keyof typeof thermostatModes] : undefined;
    if (!mode || !value || !mode.values.includes(value)) throw new UsageError("Choose a supported thermostat setting and mode.");
    next = { [mode.key]: value };
    description = `Set ${target.device.name} ${action} to ${value}`;
  }
  await deviceWrite(target.device, description, opts, () => setIot(client, target, "earth", next));
}

export async function thermostatScheduleCommand(id: string, action: "show" | "set", opts: WriteOptions & BodyOptions) {
  if (action === "set" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = requireModel(await client.resolveDevice(id), "thermostat", /^CO_EA1$/i);
  if (action === "show") {
    const properties = await iotProperties(client, target, "earth", ["query_schedule"]);
    const pointer = properties.query_schedule;
    if (typeof pointer !== "string" && typeof pointer !== "number") {
      reporter(opts).result({ device: target.device.id, schedules: [] }, "Wyze did not return a saved schedule.");
      return;
    }
    const reply = await client.signedData("earth", "/plugin/earth/query_data", {
      method: "GET", params: { did: target.wireId, purpose: "schedule", last_time: pointer, count: 1 },
    });
    const { data } = checked(z.object({ data: z.array(scheduleSchema) }), reply, "thermostat schedule");
    reporter(opts).result({ device: target.device.id, schedules: data });
    return;
  }
  const data = scheduleSchema.safeParse(await readJsonBody(opts));
  if (!data.success) throw new UsageError("Supply one seven-day schedule object from `wyze thermostat schedule show`.");
  await deviceWrite(target.device, `Replace the saved schedule on ${target.device.name}`, opts, async () => {
    const version = String(Date.now());
    await client.signedData("earth", "/plugin/earth/send_data", {
      method: "POST", body: { did: target.wireId, model: target.device.model, purpose: "schedule", create_time: version, data: data.data },
    });
    await client.signedData("earth", "/plugin/earth/set_iot_prop", {
      method: "POST", body: { did: target.wireId, model: target.device.model, is_sub_device: 0, props: { query_schedule: version } },
    });
  });
}

export async function lockCommand(id: string, action: "status" | "history" | "lock" | "unlock", opts: WriteOptions & { from?: string; to?: string; count?: string; offset?: string }) {
  if ((action === "lock" || action === "unlock") && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(id);
  if (target.device.model !== "YD.LO1") throw new UsageError("Choose a Wyze Lock (YD.LO1) with a Wi-Fi gateway.");
  if (action === "status") {
    const state = await client.lock(target);
    reporter(opts).result({ device: target.device.id, state });
    return;
  }
  if (action === "history") {
    const { start, end } = usageRange(opts.from, opts.to);
    const limit = Number(opts.count ?? "20");
    const offset = Number(opts.offset ?? "0");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
      throw new UsageError("Choose a count from 1 to 100 and a nonnegative offset.");
    }
    const history = await client.lockRecords(target, { begin: start, end, limit, offset });
    reporter(opts).result({ device: target.device.id, history });
    return;
  }
  await deviceWrite(target.device, `${action === "lock" ? "Lock" : "Unlock"} ${target.device.name}`, opts, async () => {
    await client.lock(target, action === "lock" ? "remoteLock" : "remoteUnlock");
  });
}

const vacuumModes: Record<string, [number, number]> = {
  start: [0, 1], stop: [0, 0], pause: [0, 2], dock: [3, 1], rooms: [0, 1], map: [7, 1],
};
export async function vacuumCommand(id: string, action: string, value: string | undefined, opts: WriteOptions & { from?: string; to?: string }) {
  const queries: Record<string, string> = { status: "status", maps: "memory_map/list", position: "memory_map/current_position", "current-map": "memory_map/current_map" };
  const route = Object.hasOwn(queries, action) ? queries[action] : undefined;
  if (!route && action !== "history" && !opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = requireModel(await client.resolveDevice(id), "vacuum", /^JA_RO/i);
  const base = `/plugin/venus/${encodeURIComponent(target.wireId)}`;
  if (route) {
    const path = action === "status" ? `${base}/${route}` : `/plugin/venus/${route}`;
    const data = checked(z.union([record, z.array(record)]), await client.signedData("venus", path, {
      method: "GET", params: { did: target.wireId },
    }), "vacuum");
    const allowed = ["map_id", "current_map", "user_map_name", "room_info_list", "latest_area_point_list", "status", "battery", "charge_state", "clean_state", "clean_mode", "suction", "position", "x", "y", "angle"];
    const safe = (entry: Record<string, z.core.util.JSONType>) => Object.fromEntries(Object.entries(entry).filter(([key]) => allowed.includes(key)));
    reporter(opts).result({ device: target.device.id, data: Array.isArray(data) ? data.map(safe) : safe(data) });
    return;
  }
  if (action === "history") {
    const { end, start } = usageRange(opts.from, opts.to);
    const item = z.object({
      create_time: z.union([z.string(), z.number()]), timeBegin: z.union([z.string(), z.number()]).nullish(),
      cleanType: z.number().nullish(), cleanTime: z.number().nullish(), cleanSize: z.number().nullish(),
    });
    const response = checked(z.object({ data: z.array(item) }), await client.signedData("venus", "/plugin/venus/sweep_record/query_data", {
      method: "GET", params: { did: target.wireId, purpose: "history_map", count: 20, last_time: Math.floor(end / 1000) },
    }), "vacuum cleaning history");
    reporter(opts).result({ device: target.device.id, history: response.data.filter(({ create_time }) => Number(create_time) >= start) });
    return;
  }
  if (action === "select-map") {
    if (!value || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new UsageError("Choose a numeric map ID from `wyze vacuum <device> maps`.");
    await deviceWrite(target.device, `Select map ${value} on ${target.device.name}`, opts, async () => {
      await client.signedData("venus", "/plugin/venus/memory_map/current_map", {
        method: "POST", body: { device_id: target.wireId, map_id: Number(value) },
      });
    });
    return;
  }
  if (action === "suction") {
    const level = ["quiet", "standard", "strong"].indexOf(value ?? "");
    if (level < 0) throw new UsageError("Choose quiet, standard, or strong.");
    await deviceWrite(target.device, `Set ${target.device.name} suction to ${value}`, opts, async () => {
      await client.signedData("venus", "/plugin/venus/set_iot_action", {
        method: "POST", body: { did: target.wireId, model: target.device.model, is_sub_device: 0, cmd: "set_preference", params: [{ ctrltype: 1, value: level + 1 }] },
      });
    });
    return;
  }
  const mode = Object.hasOwn(vacuumModes, action) ? vacuumModes[action] : undefined;
  if (!mode) throw new UsageError("Choose a vacuum action shown in `wyze vacuum --help`.");
  const roomIds = action === "rooms" ? value?.split(",").map(Number) : undefined;
  if (action === "rooms" && (!roomIds || !/^\d+(?:,\d+)*$/.test(value!) || roomIds.some((room) => !Number.isSafeInteger(room)))) {
    throw new UsageError("Pass one or more room IDs separated by commas.");
  }
  await deviceWrite(target.device, `Send ${action} to ${target.device.name}`, opts, async () => {
    await client.signedData("venus", `${base}/control`, {
      method: "POST", body: { type: mode[0], value: mode[1], vacuumMopMode: 0, ...(roomIds ? { rooms_id: roomIds } : {}) },
    });
  });
}

export async function scaleCommand(id: string, action: string, opts: ClientFlags & { member?: string; from?: string; to?: string }) {
  const operations: Record<string, string> = { latest: "get_latest_record", records: "get_record_range", members: "get_family_member" };
  const route = Object.hasOwn(operations, action) ? operations[action] : undefined;
  if (!route) throw new UsageError("Choose latest, records, or members.");
  const client = createClient(opts);
  const target = requireModel(await client.resolveDevice(id), "scale", /^(?:JA\.SC|WL_SC)/i);
  const range = action === "records" ? usageRange(opts.from, opts.to) : undefined;
  const data = checked(z.union([record, z.array(record), z.null()]), await client.signedData("scale", `/plugin/scale/${route}`, {
    method: "GET", params: {
      did: target.wireId, ...(opts.member ? { family_member_id: opts.member } : {}),
      ...(range ? { start_time: range.start, end_time: range.end } : {}),
    },
  }), "scale");
  reporter(opts).result({ device: target.device.id, data });
}
