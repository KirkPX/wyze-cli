import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);
const dist = resolve(import.meta.dirname ?? ".", "../dist/index.js");
const plug = { mac: "AABBCCDDEE01", nickname: "Test plug", product_model: "WLPP1", product_type: "Plug", conn_state: 1 };
const bulb = { mac: "AABBCCDDEE02", nickname: "Test bulb", product_model: "WLPA19C", product_type: "MeshLight", conn_state: 1 };
const strip = { mac: "AABBCCDDEE09", nickname: "Test strip", product_model: "HL_LSLP", product_type: "LightStrip", conn_state: 1 };
const camera = { mac: "AABBCCDDEE03", nickname: "Test camera", product_model: "WYZE_CAKP2JFUS", product_type: "Camera", conn_state: 1, device_params: { camera_thumbnails: { thumbnails_url: "https://fixture.wyzecam.com/image?signature=test-secret" } } };
const wallSwitch = { mac: "AABBCCDDEE04", nickname: "Test switch", product_model: "LD_SS1", product_type: "Switch" };
const thermostat = { mac: "CO_EA1_fixture", nickname: "Test thermostat", product_model: "CO_EA1", product_type: "Thermostat" };
const lock = { mac: "YD.LO1.fixture", nickname: "Test lock", product_model: "YD.LO1", product_type: "Lock" };
const contact = { mac: "AABBCCDDEE05", nickname: "Test sensor", product_model: "DWS3U", product_type: "ContactSensor" };
const motion = { mac: "AABBCCDDEE07", nickname: "Test motion", product_model: "PIR3U", product_type: "MotionSensor" };
const climate = { mac: "CO_TH1_fixture", nickname: "Test room sensor", product_model: "CO_TH1", product_type: "ThermostatRoomSensor" };
const senseClimate = { mac: "AABBCCDDEE08", nickname: "Test Sense climate", product_model: "TH3U", product_type: "ClimateSensor" };
const vacuum = { mac: "JA_RO2_fixture", nickname: "Test vacuum", product_model: "JA_RO2", product_type: "Vacuum" };
const scale = { mac: "AABBCCDDEE06", nickname: "Test scale", product_model: "JA.SC", product_type: "Scale" };
const home = { id: "space-1", name: "Test home", devices: [plug.mac], state: "ACTIVE" };
const homeLocation = { address1: "1 Fixture Lane", city: "Test City", state: "NY", zipcode: "12345", latitude: 10, longitude: 20 };
const room = { room_id: "room-1", room_name: "Test room", device_mac_list: [senseClimate.mac] };
const senseRoomRequest = {
  sc: "a626948714654991afd3c0dbd7cdb901", sv: "3d212102eb5c48848d6cbc961a8277b3",
  phone_system_type: "2", phone_id: "test-phone", app_ver: "com.hualai___2.22.21",
  access_token: "test-access", app_name: "com.hualai", app_version: "2.22.21",
};
const lighting = [{ pid: "P1501", pvalue: "55" }];
const preset = { scene_id: "preset-3", scene_name: "Fixture preset", scene_property_list: [{ property_list: lighting }] };
const customScene = { scene_id: "saved-8", nickname: "Fixture scene", device_property_list: [{ device_mac: bulb.mac, property_list: lighting }] };
const schedule = Object.fromEntries(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day) =>
  [day, [{ name: "home", time: "07:00", hsp: "68", csp: "72" }]]));
const vendorFixtureHosts = [
  "https://fixture.wyzecam.com", "https://hms.api.wyze.com", "https://wyze-sirius-service.wyzecam.com",
  "https://wyze-earth-service.wyzecam.com", "https://wyze-venus-service-vn.wyzecam.com",
  "https://wyze-scale-service.wyzecam.com", "https://yd-saas-toc.wyzecam.com",
  "https://wyze-upgrade-service.wyzecam.com", "https://wyze-membership-service.wyzecam.com", "https://app.wyzecam.com",
];
const group = { group_id: 7, group_type_id: 2, group_name: "Fixture group", device_list: [
  { device_mac: plug.mac, product_model: plug.product_model },
] };
const lightGroup = { group_id: 8, group_type_id: 1, group_name: "Light group", device_list: [{ device_mac: bulb.mac, product_model: bulb.product_model }] };
type Call = { path: string; method: string; body: Record<string, unknown> };

async function fixture<T>(work: (cli: (...args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>, calls: Call[], dir: string) => Promise<T>, opts: { emptyMonitoring?: boolean; roomList?: unknown } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wyze-api-fixture-"));
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks).toString();
    const body = bytes ? JSON.parse(bytes) : {};
    const path = req.url!;
    calls.push({ path, method: req.method!, body });
    if (path.startsWith("/image") || path.startsWith("/recording")) {
      res.end("fixture media bytes");
      return;
    }
    res.setHeader("content-type", "application/json");
    if (path === "/api/v1/home-hub/spaces") {
      res.end(JSON.stringify({ status: 200, response: req.method === "GET" ? [{ ...home, location: homeLocation }] : {} }));
      return;
    }
    if (path.startsWith("/api/v1/monitoring/") || path === "/api/v1/reme-alarm") {
      res.end(JSON.stringify({ status: 200, message: "disarm" }));
      return;
    }
    if (path.startsWith("/openapi/lock/v1/info?")) {
      res.end(JSON.stringify({ code: 1, device: { locker_status: { hardlock: 2, door: 2 }, token: "private-fixture" } }));
      return;
    }
    if (path.startsWith("/openapi/v1/safety/family_record?")) {
      res.end(JSON.stringify({ family_record: [{
        eventid: "7", time: 1796947200000, priority: 1,
        detail: { source: 2, left_open_time: 0, comment: "private-fixture-details" },
      }] }));
      return;
    }
    let data: unknown = {};
    if (path.endsWith("get_object_list")) data = { device_list: [plug, bulb, strip, camera, wallSwitch, thermostat, lock, contact, motion, climate, senseClimate, vacuum, scale], device_group_list: [group, lightGroup] };
    if (path.endsWith("get_device_Info")) {
      data = body.device_mac === motion.mac ? { motion_state: 1 }
        : { firmware_ver: "1.0.0", hardware_ver: "3", device_params: { open_close_state: "1", battery: 75 } };
    }
    if (path === "/app/v2/share_user/get_list") data = { share_user_list: [{ share_user_name: "test-user", share_device_list: [{ device_mac: plug.mac }] }] };
    if (path === "/app/v2/invite_user/get_list") data = { invite_user_list: [{ invite_user_name: "test-invite", invite_device_list: [{ device_mac: plug.mac }] }] };
    if (path === "/app/device/get_share_info_list") data = { share_info_list: [{ share_id: 7, share_device_mac: plug.mac }] };
    if (path === "/app/v2/room/get_list") {
      const hasAppFields = Object.entries(senseRoomRequest).every(([name, value]) => body[name] === value);
      if (req.method !== "POST" || !hasAppFields || typeof body.ts !== "number" ||
          req.headers["content-type"] !== "application/json; charset=utf-8" ||
          !req.headers["user-agent"]?.startsWith("wyze_android/2.22.21")) {
        res.statusCode = 500;
        res.end(JSON.stringify({}));
        return;
      }
      data = { room_list: opts.roomList === undefined ? [room] : opts.roomList };
    }
    if (path === "/app/v2/binding_mode/get") data = { device_mid: "01", device_pid: "08" };
    if (path === "/app/v2/default_scene/get_list") data = { default_scene_list: [preset] };
    if (path === "/app/v2/instance_scene/get_device_list") data = { list: [customScene] };
    if (path === "/app/v2/device/get_property_list") {
      data = body.device_mac === strip.mac ? { property_list: [
        { pid: "P1522", value: "6", ts: 7 }, { pid: "P1534", value: "private-fixture-key" },
        { pid: "P1535", value: null },
      ] } : { property_list: lighting };
    }
    if (path === "/app/v2/upgrade/get_upgrade_firmware_ex") data = [{ id: 12, firmware_ver: "1.0.1", from_official: true }];
    if (path === "/app/v2/upgrade/get_firmware_detail") data = {
      device_model: vacuum.product_model, firmware_ver: "1.0.1", firmware_md5: "a".repeat(32),
      firmware_url: "https://fixture.wyzecam.com/official-package?signature=fixture-firmware",
    };
    if (path.startsWith("/app/v2/upgrade/firmware_version?")) data = { firmwareVersion: "1.0.0", status: "ok" };
    if (path.startsWith("/app/v2/upgrade/get_upgrade_status?")) data = path.includes("firmware_ver=1.0.0") ? undefined : { status: "done", update_time: 123 };
    if (path === "/app/v4/camera/get-streams") data = [{ params: {
      signaling_url: "wss://m-fixture.kinesisvideo.us-east-1.amazonaws.com/?sig=fixture-sign",
      ice_servers: [
        { url: "stun:stun.kinesisvideo.us-east-1.amazonaws.com:443" },
        { url: "turn:relay.kinesisvideo.us-east-1.amazonaws.com:443", username: "test-user", credential: "fixture-credential" },
        { url: "turn:evil.example:443", credential: "unexpected" },
      ],
    } }];
    if (path.startsWith("/platform/v2/membership/get_plan_binding_list_by_user?")) data = opts.emptyMonitoring ? [] : {
      binding_list: [{ device_list: [{ device_id: "fixture-hms" }] }],
    };
    if (path.startsWith("/plugin/sirius/get_iot_prop?")) data = { props: { "switch-power": true, single_press_type: 1 } };
    if (path.startsWith("/plugin/earth/get_iot_prop?")) data = { props: { temp_unit: "F", temperature: "69", humidity: "42", query_schedule: "123", battery: 85 } };
    if (path.startsWith("/plugin/earth/query_data?")) data = { data: [schedule] };
    if (path.startsWith("/plugin/venus/memory_map/list?")) data = [{ map_id: 7, room_info_list: [{ room_id: 2 }], img_url: "https://fixture.wyzecam.com/map?secret=signature" }];
    if (path.startsWith("/plugin/venus/") && path.includes("?") && !Array.isArray(data)) data = { status: "idle", map_id: 7, x: 1, y: 2 };
    if (path.startsWith("/plugin/venus/sweep_record/query_data?")) data = { data: [
      { create_time: 1796947200000, cleanTime: 25, cleanSize: 2000, map_img_big_url: "secret-fixture-url" },
    ] };
    if (path.startsWith("/plugin/scale/get_latest_record?")) data = { weight: 72, family_member_id: "fixture-member" };
    if (path.startsWith("/plugin/scale/get_record_range?")) data = [{ weight: 72 }];
    if (path.startsWith("/plugin/scale/get_family_member?")) data = [{ family_member_id: "fixture-member" }];
    if (path.endsWith("get_event_list")) data = { event_list: [{
      event_id: "event-7", device_mac: camera.mac, event_ts: 1796947200000, event_value: "1001", read_state: 0,
      file_list: [{ file_id: "recording-1", type: 2, url: "https://fixture.wyzecam.com/recording?signature=test-secret" }],
    }] };
    res.end(JSON.stringify({ code: 1, data }));
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test server address");
    const origin = `http://127.0.0.1:${address.port}`;
    const file = join(dir, "credentials.json");
    writeFileSync(file, JSON.stringify({ "session:default": JSON.stringify({
      credentials: { email: "fixture@example.com", passwordDigest: "a".repeat(32), keyId: "test-id", apiKey: "test-key" },
      origin, phoneId: "test-phone", tokens: { access_token: "test-access", refresh_token: "test-refresh" },
    }) }), { mode: 0o600 });
    const hook = join(dir, "no-network.mjs");
    const cameraTransport = join(dir, "camera-worker.cjs");
    writeFileSync(cameraTransport, `const { writeFileSync } = require("node:fs");
    (async () => {
      let input = "";
      for await (const chunk of process.stdin) input += chunk;
      const options = JSON.parse(input);
      writeFileSync(${JSON.stringify(join(dir, "camera-request.json"))}, JSON.stringify(options));
      if (!options.signalingUrl.includes("fixture-sign")) process.exit(2);
      if (options.seconds) process.stdout.write(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
      else process.stdout.write(options.timeoutMs === 5000 ? Buffer.from([0x00]) : Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    })();`);
    writeFileSync(hook, `import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";
const spawn = childProcess.spawn;
childProcess.spawn = (cmd, args, opts) => spawn(cmd,
  args?.[0]?.endsWith("wyze-camera.cjs") ? [${JSON.stringify(cameraTransport)}] : args, opts);
const realExec = promisify(childProcess.execFile);
childProcess.execFile = childProcess.execFile.bind(childProcess);
Object.defineProperty(childProcess.execFile, promisify.custom, { value: async (cmd, args, opts) => {
  if (cmd !== "swift" || !args[0].endsWith("wyze-bluetooth.swift")) return realExec(cmd, args, opts);
  return { stdout: JSON.stringify({ state: args[1] === "2" ? "permission" : "ready", advertisements: [
    { mac: "aabbccddee10", mid: "01", pid: "09" },
    { mac: "aabbccddee11", mid: "02", pid: "08" },
    { mac: "aabbccddee12", mid: "01", pid: "03" },
  ] }), stderr: "" };
} });
syncBuiltinESMExports();
const fetchLocal = globalThis.fetch;
globalThis.fetch = (request, opts) => {
  const url = new URL(request);
  if (${JSON.stringify(vendorFixtureHosts)}.includes(url.origin)) return fetchLocal(${JSON.stringify(origin)} + url.pathname + url.search, opts);
  if (url.origin !== ${JSON.stringify(origin)}) throw new Error("Real API access is disabled");
  return fetchLocal(request, opts);
};\n`);
    return await work(async (...args) => {
      try {
        return { code: 0, ...await run(process.execPath, ["--import", pathToFileURL(hook).href, dist, "--json", ...args], {
          env: { ...process.env, WYZE_BASE_URL: origin, WYZE_CLI_CREDENTIAL_STORE: "file", WYZE_CLI_CREDENTIALS_FILE: file },
        }) };
      } catch (error) {
        const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
        return { code, stdout, stderr };
      }
    }, calls, dir);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(dir, { recursive: true, force: true });
  }
}

it("guards rename and sends just the selected device and nickname", async () => {
  await fixture(async (cli, calls) => {
    const args = ["rename", "Test plug", "Porch plug"];
    expect((await cli(...args, "--yes", "--read-only")).code).toBe(1);
    expect((await cli(...args)).code).toBe(1);
    expect(JSON.parse((await cli(...args, "--dry-run")).stdout)).toMatchObject({ changed: false, dryRun: true });
    expect(calls.every((call) => call.path.endsWith("get_object_list"))).toBe(true);
    const result = await cli(...args, "--yes");
    expect(result.code, result.stderr).toBe(0);
    expect(calls.at(-1)).toMatchObject({ path: "/app/device/set_device_info", body: {
      device_mac: plug.mac, device_nickname: "Porch plug",
    } });
    const unchanged = await cli("rename", "Test plug", "Test plug", "--yes");
    expect(JSON.parse(unchanged.stdout)).toMatchObject({ changed: false });
  });
});

it("removes only the selected device after confirmation", async () => {
  await fixture(async (cli, calls) => {
    const args = ["remove", "Test plug"];
    expect((await cli(...args, "--yes", "--read-only")).code).toBe(1);
    expect((await cli(...args)).code).toBe(1);
    expect(JSON.parse((await cli(...args, "--dry-run")).stdout)).toMatchObject({ changed: false, dryRun: true });
    expect(calls.every((call) => call.path.endsWith("get_object_list"))).toBe(true);
    const result = await cli(...args, "--yes");
    expect(result.code, result.stderr).toBe(0);
    expect(calls.at(-1)).toMatchObject({ path: "/app/device/delete_device", body: { device_mac: plug.mac } });
  });
});


async function expectWrite(
  cli: (...args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>,
  calls: Call[],
  args: string[],
  endpoint: string,
  body: unknown,
  method = "POST"
) {
  const mutations = () => calls.filter((call) => call.path === endpoint && call.method === method);
  const writes = () => mutations().length;
  const before = writes();
  expect((await cli(...args, "--yes", "--read-only")).code).toBe(1);
  expect((await cli(...args)).code).toBe(1);
  const preview = await cli(...args, "--dry-run");
  expect(preview.code, preview.stderr).toBe(0);
  expect(JSON.parse(preview.stdout)).toMatchObject({ changed: false, dryRun: true });
  expect(writes()).toBe(before);
  const applied = await cli(...args, "--yes");
  expect(applied.code, applied.stderr).toBe(0);
  expect(writes()).toBe(before + 1);
  expect(mutations().at(-1)).toMatchObject({ body });
}

it("reads group membership and guards every group write", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("groups", "list")).stdout)).toEqual({ groups: [group, lightGroup] });
    await expectWrite(cli, calls, ["groups", "create", "Porch group", "Test plug", "--type", "2"], "/app/v2/device_group/add", {
      group_type_id: 2, group_name: "Porch group", device_list: group.device_list,
    });
    await expectWrite(cli, calls, ["groups", "rename", "7", "Renamed group"], "/app/v2/device_group/set", {
      group_id: 7, group_name: "Renamed group", device_list: group.device_list,
    });
    await expectWrite(cli, calls, ["groups", "members", "Fixture group", "Test bulb"], "/app/v2/device_group/set", {
      group_id: 7, group_name: group.group_name, device_list: [{ device_mac: bulb.mac, product_model: bulb.product_model }],
    });
    await expectWrite(cli, calls, ["groups", "delete", "7"], "/app/v2/device_group/delete", { group_id: 7 });
  });
});


it("guards bulb and group lighting changes", async () => {
  await fixture(async (cli, calls) => {
    const meshEndpoint = "/app/v2/auto/run_action_list";
    for (const [setting, value, pid, wireValue] of [
      ["brightness", "35", "P1501", "35"], ["white", "3500", "P1502", "3500"],
      ["color", "#aa5500", "P1507", "AA5500"], ["sun-match", "on", "P1528", "1"],
    ]) {
      await expectWrite(cli, calls, ["light", "Test bulb", setting!, value!], meshEndpoint, { action_list: [{
        action_key: "set_mesh_property", instance_id: bulb.mac,
        action_params: { list: [{ mac: bulb.mac, plist: [{ pid, pvalue: wireValue }] }] },
      }] });
    }
    await expectWrite(cli, calls, ["groups", "light", "Light group", "brightness", "40"], meshEndpoint, {
      action_list: [{ instance_id: bulb.mac, action_params: { list: [{ mac: bulb.mac, plist: [{ pid: "P1501", pvalue: "40" }] }] } }],
    });
    await expectWrite(cli, calls, ["groups", "power", "7", "off"], "/app/v2/device_group/set_property_list", {
      group_id: 7, property_list: [{ pid: "P3", pvalue: "0" }],
    });
  });
});


it("controls camera settings and the attached garage controller through guarded requests", async () => {
  await fixture(async (cli, calls) => {
    for (const [setting, pid, value] of [
      ["motion", "P1001", "0"], ["recording", "P1047", "0"], ["notifications", "P1", "0"],
      ["sound", "P1048", "0"], ["light", "P1056", "2"],
    ]) {
      await expectWrite(cli, calls, ["camera", "set", "Test camera", setting!, "off"], "/app/v2/device/set_property", {
        device_mac: camera.mac, pid, pvalue: value,
      });
    }
    for (const setting of ["power", "siren"]) {
      await expectWrite(cli, calls, ["camera", "set", "Test camera", setting, "off"], "/app/v2/auto/run_action", {
        instance_id: camera.mac, action_key: `${setting}_off`,
      });
    }
    await expectWrite(cli, calls, ["garage", "trigger", "Test camera"], "/app/v2/auto/run_action", {
      instance_id: camera.mac, action_key: "garage_door_trigger",
    });
  });
});

it("queries event details, marks notifications and saves media without printing a signed URL", async () => {
  await fixture(async (cli, calls, dir) => {
    const list = await cli("events", "list", "--device", "Test camera", "--count", "5");
    expect(list.code, list.stderr).toBe(0);
    expect(JSON.parse(list.stdout).events).toMatchObject([{ event_id: "event-7", files: [{ id: "recording-1", type: 2 }] }]);
    expect(list.stdout).not.toContain("test-secret");
    expect(calls.at(-1)).toMatchObject({ body: { count: 5, device_mac_list: [camera.mac] } });
    await expectWrite(cli, calls, ["events", "mark", "Test camera", "event-7", "--unread"], "/app/v2/device_event/set_read_state_list", {
      read_state: 0, event_list: [{ device_mac: camera.mac, event_id_list: ["event-7"] }],
    });
    const recording = join(dir, "recording.mp4");
    const image = join(dir, "thumbnail.jpg");
    for (const [args, output, prefix] of [
      [["events", "download", "Test camera", "event-7", recording], recording, "/recording"],
      [["camera", "thumbnail", "Test camera", image], image, "/image"],
    ] as const) {
      const before = calls.filter((call) => call.path.startsWith(prefix)).length;
      expect((await cli(...args, "--read-only", "--yes")).code).toBe(1);
      expect((await cli(...args)).code).toBe(1);
      expect((await cli(...args, "--dry-run")).code).toBe(0);
      expect(calls.filter((call) => call.path.startsWith(prefix))).toHaveLength(before);
      const saved = await cli(...args, "--yes");
      expect(saved.code, saved.stderr).toBe(0);
      expect(saved.stdout).not.toContain("test-secret");
      expect(readFileSync(output, "utf8")).toBe("fixture media bytes");
      expect((await cli(...args, "--yes")).code).toBe(1);
      expect(readFileSync(output, "utf8")).toBe("fixture media bytes");
    }
  });
});

it("lists homes and reads contact and climate sensors", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("homes")).stdout)).toEqual({ homes: [home] });
    expect(JSON.parse((await cli("sensor", "Test sensor")).stdout)).toMatchObject({ readings: { open_close_state: 1, battery: 75 } });
    expect(calls.at(-1)).toMatchObject({ body: { device_mac: contact.mac, device_model: contact.product_model } });
    expect(JSON.parse((await cli("sensor", "Test motion")).stdout)).toMatchObject({ readings: { motion_state: 1 } });
    expect(JSON.parse((await cli("sensor", "Test room sensor")).stdout)).toMatchObject({ readings: { temperature: "69", humidity: "42" } });
    const query = new URL(calls.at(-1)!.path, "http://fixture.local").searchParams;
    expect(query.get("did")).toBe(climate.mac);
    expect(query.get("keys")).toBe("temperature,humidity,temperature_unit,battery");
  });
});

it("reads switch settings and guards each supported setting change", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("switch", "Test switch")).stdout)).toMatchObject({ settings: { "switch-power": true, single_press_type: 1 } });
    for (const [setting, key, value] of [
      ["power", "switch-power", true], ["led", "led_state", true], ["smart", "switch-iot", true], ["vacation", "vacation_mode", 0],
    ] as const) {
      await expectWrite(cli, calls, ["switch", "Test switch", setting, "on"], "/plugin/sirius/set_iot_prop_by_topic", {
        did: wallSwitch.mac, model: wallSwitch.product_model, props: { [key]: value }, is_sub_device: 0,
      });
    }
  });
});

it("reads thermostat controls and updates schedules only after confirmation", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("thermostat", "status", "Test thermostat")).stdout)).toMatchObject({ settings: { temperature: "69", temp_unit: "F" } });
    for (const [action, value, props] of [
      ["mode", "heat", { mode_sys: "heat" }], ["fan", "auto", { fan_mode: "auto" }], ["preset", "home", { current_scenario: "home" }],
    ] as const) {
      await expectWrite(cli, calls, ["thermostat", action, "Test thermostat", value], "/plugin/earth/set_iot_prop_by_topic", {
        did: thermostat.mac, model: thermostat.product_model, props, is_sub_device: 0,
      });
    }
    const temp = ["thermostat", "temperature", "Test thermostat", "--heat", "68", "--cool", "72"];
    await expectWrite(cli, calls, [...temp, "--unit", "F"], "/plugin/earth/set_iot_prop_by_topic", { props: { heat_sp: "68", cool_sp: "72" } });
    const count = calls.filter((call) => call.path === "/plugin/earth/set_iot_prop_by_topic").length;
    expect((await cli(...temp, "--unit", "C", "--yes")).code).toBe(1);
    expect(calls.filter((call) => call.path === "/plugin/earth/set_iot_prop_by_topic")).toHaveLength(count);
    expect(JSON.parse((await cli("thermostat", "schedule", "show", "Test thermostat")).stdout)).toMatchObject({ schedules: [schedule] });
    const update = ["thermostat", "schedule", "set", "Test thermostat", "--data", JSON.stringify(schedule)];
    await expectWrite(cli, calls, update, "/plugin/earth/send_data", {
      did: thermostat.mac, model: thermostat.product_model, purpose: "schedule", data: schedule,
    });
    expect(calls.filter((call) => call.path === "/plugin/earth/set_iot_prop")).toHaveLength(1);
    const version = calls.find((call) => call.path === "/plugin/earth/send_data")?.body.create_time;
    expect(typeof version).toBe("string");
    expect(calls.at(-1)).toMatchObject({ path: "/plugin/earth/set_iot_prop", body: { props: { query_schedule: version } } });
    expect((await cli("thermostat", "schedule", "set", "Test thermostat", "--data", '{"MON":[]}', "--yes")).code).toBe(1);
  });
});

it("reads only lock-state details and guards lock and unlock", async () => {
  await fixture(async (cli, calls) => {
    const status = await cli("lock", "status", "Test lock");
    expect(status.code, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ state: { locker_status: { hardlock: 2, door: 2 } } });
    expect(status.stdout).not.toContain("private-fixture");
    const query = new URL(calls.at(-1)!.path, "http://fixture.local").searchParams;
    expect(query.get("uuid")).toBe("fixture");
    expect(query.get("sign")).toMatch(/^[0-9a-f]{32}$/);
    for (const [action, wire] of [["lock", "remoteLock"], ["unlock", "remoteUnlock"]]) {
      await expectWrite(cli, calls, ["lock", action!, "Test lock"], "/openapi/lock/v1/control", { uuid: "fixture", action: wire });
    }
  });
});

it("reads vacuum and scale data, and guards every vacuum control", async () => {
  await fixture(async (cli, calls) => {
    const maps = await cli("vacuum", "Test vacuum", "maps");
    expect(JSON.parse(maps.stdout)).toMatchObject({ data: [{ map_id: 7, room_info_list: [{ room_id: 2 }] }] });
    expect(maps.stdout).not.toContain("signature");
    for (const action of ["status", "current-map", "position"]) {
      expect(JSON.parse((await cli("vacuum", "Test vacuum", action)).stdout)).toMatchObject({ data: { status: "idle" } });
    }
    for (const [action, type, value] of [
      ["start", 0, 1], ["stop", 0, 0], ["pause", 0, 2], ["dock", 3, 1], ["rooms", 0, 1], ["map", 7, 1],
    ] as const) {
      await expectWrite(cli, calls, ["vacuum", "Test vacuum", action, ...(action === "rooms" ? ["2,5"] : [])], `/plugin/venus/${vacuum.mac}/control`, {
        type, value, vacuumMopMode: 0, ...(action === "rooms" ? { rooms_id: [2, 5] } : {}),
      });
    }
    expect(JSON.parse((await cli("scale", "Test scale", "latest")).stdout)).toMatchObject({ data: { weight: 72 } });
    expect(JSON.parse((await cli("scale", "Test scale", "records", "--member", "fixture-member")).stdout)).toMatchObject({ data: [{ weight: 72 }] });
    expect(JSON.parse((await cli("scale", "Test scale", "members")).stdout)).toMatchObject({ data: [{ family_member_id: "fixture-member" }] });
  });
});

it("keeps the rest of the home intact across guarded edits", async () => {
  await fixture(async (cli, calls) => {
    const source = "/api/v1/home-hub/spaces";
    const location = ["--data", JSON.stringify(homeLocation)];
    await expectWrite(cli, calls, ["homes", "create", "Temporary home", ...location], source, {
      name: "Temporary home", state: "OCCUPIED", location: homeLocation, devices: [],
    });
    await expectWrite(cli, calls, ["homes", "rename", "space-1", "Renamed home"], source, {
      ...home, name: "Renamed home", location: homeLocation,
    }, "PUT");
    await expectWrite(cli, calls, ["homes", "members", "space-1", "Test camera"], source, {
      ...home, devices: [camera.mac], location: homeLocation,
    }, "PUT");
    const newLocation = { ...homeLocation, latitude: 30 };
    await expectWrite(cli, calls, ["homes", "location", "space-1", "--data", JSON.stringify(newLocation)], source, {
      ...home, location: newLocation,
    }, "PUT");
    await expectWrite(cli, calls, ["homes", "delete", "space-1"], source, [{ ...home, location: homeLocation }], "DELETE");
  });
});

it("reads sharing and guards invited, existing and removed access", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("share", "list")).stdout)).toMatchObject({
      shared: [{ share_user_name: "test-user", share_device_list: [{ device_mac: plug.mac }] }],
      invited: [{ invite_user_name: "test-invite" }],
    });
    expect(JSON.parse((await cli("share", "inbox")).stdout)).toMatchObject({ invitations: [{ share_id: 7, share_device_mac: plug.mac }] });
    for (const [action, user, endpoint, query] of [
      ["add", "test-user", "/app/device/share_device", { user_name: "test-user" }],
      ["revoke", "test-user", "/app/device/delete_device_user", { user_name: "test-user" }],
      ["invite", "recipient@example.com", "/app/user/invite_other_user", { invited_email: "recipient@example.com" }],
    ] as const) {
      await expectWrite(cli, calls, ["share", action, "Test plug", user], endpoint, { ...query, device_mac: plug.mac });
    }
    for (const [action, wire] of [["accept", 1], ["decline", 2]] as const) {
      await expectWrite(cli, calls, ["share", action, "7"], "/app/device/accept_share_device", { share_id: 7, accept_share: wire });
    }
    await expectWrite(cli, calls, ["share", "cancel", "7"], "/app/device/delete_share_info", { share_id: [7] });
  });
});

it("reads firmware availability, current version and update status without changing devices", async () => {
  await fixture(async (cli, calls) => {
    const check = await cli("firmware", "check", "Test plug", "--read-only");
    expect(check.code, check.stderr).toBe(0);
    expect(JSON.parse(check.stdout)).toMatchObject({ current: "1.0.0", updates: [{ firmware_ver: "1.0.1" }] });
    expect(calls.at(-1)).toMatchObject({ path: "/app/v2/upgrade/get_upgrade_firmware_ex", body: {
      device_id: plug.mac, device_model: plug.product_model, current_ver: "1.0.0", hardware_ver: "3", testcode: "",
    } });
    expect(JSON.parse((await cli("firmware", "current", "Test plug")).stdout)).toMatchObject({ firmware: { firmwareVersion: "1.0.0" } });
    expect(JSON.parse((await cli("firmware", "status", "Test plug", "--firmware-version", "1.0.1")).stdout)).toMatchObject({ firmware: { status: "done" } });
    const params = new URL(calls.at(-1)!.path, "http://fixture.local").searchParams;
    expect(params.get("firmware_ver")).toBe("1.0.1");
  });
});

it("reads the monitoring state and guards every mode and alarm change", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("monitoring", "list")).stdout)).toEqual({ systems: ["fixture-hms"] });
    expect(JSON.parse((await cli("monitoring", "status")).stdout)).toEqual({ system: "fixture-hms", mode: "disarm" });
    expect((await cli("monitoring", "home", "--system", "other", "--yes")).code).toBe(1);
    for (const mode of ["home", "away", "disarm"]) {
      await expectWrite(cli, calls, ["monitoring", mode], "/api/v1/monitoring/v1/profile/active?hms_id=fixture-hms", [
        { state: "home", active: mode === "home" }, { state: "away", active: mode === "away" },
      ], "PATCH");
    }
    await expectWrite(cli, calls, ["monitoring", "cancel-alarm"], "/api/v1/reme-alarm", {
      hms_id: "fixture-hms", remediation_id: "emergency",
    }, "DELETE");
  });
});

it("saves a fake live frame without exposing the connection details", async () => {
  await fixture(async (cli, calls, dir) => {
    const output = join(dir, "live.jpg");
    const args = ["camera", "snapshot", "Test camera", output, "--substream"];
    const route = "/app/v4/camera/get-streams";
    await expectWrite(cli, calls, args, route, { device_list: [{
      device_id: camera.mac, device_model: camera.product_model, provider: "webrtc",
      parameters: { use_trickle: true, sub_stream: true },
    }] });
    expect(readFileSync(output)).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const getRequest = () => JSON.parse(readFileSync(join(dir, "camera-request.json"), "utf8"));
    expect(getRequest()).toMatchObject({ iceServers: [{ urls: ["stun:stun.kinesisvideo.us-east-1.amazonaws.com:443"] }] });
    expect(getRequest().iceServers).toHaveLength(1);
    const before = calls.filter((call) => call.path === route).length;
    expect((await cli(...args, "--yes")).code).toBe(1);
    expect(calls.filter((call) => call.path === route)).toHaveLength(before);
    const relay = await cli("camera", "snapshot", "Test camera", join(dir, "relay.jpg"), "--relay", "--yes");
    expect(relay.code, relay.stderr).toBe(0);
    expect(relay.stdout).not.toContain("fixture-sign");
    expect(relay.stdout).not.toContain("fixture-credential");
    expect(getRequest().iceServers).toHaveLength(2);
    const invalid = join(dir, "invalid.jpg");
    expect((await cli("camera", "snapshot", "Test camera", invalid, "--timeout", "5", "--yes")).code).toBe(1);
    expect(() => readFileSync(invalid)).toThrow(/ENOENT/);
  });
});

it("records video for the selected duration after confirmation", async () => {
  await fixture(async (cli, calls, dir) => {
    const output = join(dir, "video.mkv");
    const args = ["camera", "record", "Test camera", output, "--seconds", "10"];
    await expectWrite(cli, calls, args, "/app/v4/camera/get-streams", { device_list: [{
      device_id: camera.mac, device_model: camera.product_model, provider: "webrtc",
    }] });
    expect(readFileSync(output)).toEqual(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    expect(JSON.parse(readFileSync(join(dir, "camera-request.json"), "utf8"))).toMatchObject({ seconds: 10 });
    expect((await cli("camera", "record", "Test camera", output, "--seconds", "0", "--yes")).code).toBe(1);
  });
});

it("reads Sense rooms and verifies the guards on create, assign and delete", async () => {
  await fixture(async (cli, calls) => {
    expect(JSON.parse((await cli("rooms", "list")).stdout)).toEqual({ rooms: [room] });
    await expectWrite(cli, calls, ["rooms", "create", "Another room"], "/app/v2/room/add", { room_name: "Another room" });
    await expectWrite(cli, calls, ["rooms", "assign", "Test room", "Test Sense climate"], "/app/v2/room/add_device_list", {
      room_id: room.room_id, device_mac_list: [senseClimate.mac],
    });
    expect((await cli("rooms", "assign", "Test room", "Test plug", "--yes")).code).toBe(1);
    await expectWrite(cli, calls, ["rooms", "delete", room.room_id], "/app/v2/room/delete", { room_id: room.room_id });
  });
});

it.each([{ roomList: [] }, { roomList: [{ room_id: 7, room_name: "Fixture room" }] }])("reads Sense room lists with the Android request fields (%j)", async ({ roomList }) => {
  await fixture(async (cli, calls) => {
    const result = await cli("rooms", "list", "--read-only");
    expect(result.code, result.stderr).toBe(0);
    const rooms = roomList.map((room) => ({ ...room, room_id: String(room.room_id) }));
    expect(JSON.parse(result.stdout)).toEqual({ rooms });
    expect(calls).toEqual([{
      path: "/app/v2/room/get_list", method: "POST", body: { ...senseRoomRequest, ts: expect.any(Number) },
    }]);
  }, { roomList });
});

it("rejects a malformed Sense room list", async () => {
  await fixture(async (cli, calls) => {
    const result = await cli("rooms", "list", "--read-only");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr).message).toContain("unexpected Sense rooms reply");
    expect(calls).toHaveLength(1);
  }, { roomList: {} });
});

it("lists and applies light presets and guards every saved scene change", async () => {
  await fixture(async (cli, calls) => {
    const list = await cli("light-scenes", "list", "Test bulb");
    expect(list.code, list.stderr).toBe(0);
    expect(JSON.parse(list.stdout)).toMatchObject({ presets: [preset], saved: [customScene] });
    for (const id of [preset.scene_id, customScene.scene_id]) {
      await expectWrite(cli, calls, ["light-scenes", "apply", "Test bulb", id], "/app/v2/auto/run_action_list", {
        action_list: [{ instance_id: bulb.mac, action_params: { list: [{ mac: bulb.mac, plist: lighting }] } }],
      });
    }
    await expectWrite(cli, calls, ["light-scenes", "create", "Test bulb", "Temporary scene"], "/app/v2/instance_scene/add_device_list", {
      instance_id: bulb.mac, instance_type: 1, nickname: "Temporary scene", device_property_list: customScene.device_property_list,
    });
    await expectWrite(cli, calls, ["light-scenes", "replace", "Test bulb", customScene.scene_id, "--name", "New name"], "/app/v2/instance_scene/set_device_list", {
      scene_id: customScene.scene_id, nickname: "New name", device_property_list: customScene.device_property_list,
    });
    await expectWrite(cli, calls, ["light-scenes", "delete", "Test bulb", customScene.scene_id], "/app/v2/instance_scene/delete", { scene_id: customScene.scene_id });
  });
});

it("starts only the selected official firmware update after confirmation", async () => {
  await fixture(async (cli, calls) => {
    const args = ["firmware", "update", "Test vacuum", "--firmware-version"];
    const detail = "/app/v2/upgrade/get_firmware_detail";
    const upgrade = "/plugin/venus/set_iot_action";
    expect((await cli(...args, "0.1.0", "--yes")).code).toBe(1);
    const result = await cli(...args, "1.0.1", "--dry-run");
    expect(result.code, result.stderr).toBe(0);
    expect(calls.every((call) => call.path !== detail && call.path !== upgrade)).toBe(true);
    await expectWrite(cli, calls, [...args, "1.0.1"], upgrade, {
      cmd: "upgrade", did: vacuum.mac, model: vacuum.product_model, is_sub_device: 0,
      params: { firmware_ver: "1.0.1", firmware_md5: "a".repeat(32), firmware_url: expect.stringContaining("fixture-firmware") },
    });
    expect(calls.filter((call) => call.path === detail)).toEqual([expect.objectContaining({
      body: expect.objectContaining({ id: "12", device_id: vacuum.mac, current_ver: "1.0.0", hardware_ver: "3" }),
    })]);
    expect((await cli("firmware", "update", "Test plug", "--firmware-version", "1.0.1", "--yes")).code).toBe(1);
  });
});

it.skipIf(process.platform !== "darwin")("matches only WLPP1CFH advertisements and stops if Bluetooth needs permission", async () => {
  await fixture(async (cli, calls) => {
    const denied = await cli("setup", "--bluetooth", "--scan", "--read-only", "--wait", "2");
    expect(denied.code).toBe(1);
    expect(denied.stderr).toContain("Allow Bluetooth");
    expect(calls).toHaveLength(0);
    const scan = await cli("setup", "--bluetooth", "--scan", "--read-only");
    expect(scan.code, scan.stderr).toBe(0);
    expect(JSON.parse(scan.stdout)).toEqual({ devices: [{ mac: "aabbccddee10", model: "WLPP1CFH" }] });
    expect(calls).toEqual([expect.objectContaining({ path: "/app/v2/binding_mode/get", body: expect.objectContaining({ device_model: "WLPP1CFH" }) })]);
  });
});

it("guards thermostat holds, the controls lock and comfort changes", async () => {
  await fixture(async (cli, calls) => {
    const until = "2099-01-01T12:00:00Z";
    for (const [setting, value, props] of [
      ["hold", until, { device_hold: "1", device_hold_time: String(Date.parse(until) / 1000) }],
      ["hold", "clear", { asw_hold: "0", device_hold: "0", device_hold_time: "0" }],
      ["lock-controls", "on", { kid_lock: "1" }],
      ["comfort", "3", { save_comfort_balance: "3" }],
    ] as const) {
      await expectWrite(cli, calls, ["thermostat", setting, "Test thermostat", value], "/plugin/earth/set_iot_prop_by_topic", {
        did: thermostat.mac, props,
      });
    }
    expect((await cli("thermostat", "hold", "Test thermostat", "2000-01-01T00:00:00Z", "--yes")).code).toBe(1);
  });
});

it("reads vacuum history, and guards suction and map selection", async () => {
  await fixture(async (cli, calls) => {
    const history = await cli("vacuum", "Test vacuum", "history", "--from", "2026-12-10", "--to", "2026-12-12");
    expect(history.code, history.stderr).toBe(0);
    expect(JSON.parse(history.stdout)).toMatchObject({ history: [{ cleanTime: 25, cleanSize: 2000 }] });
    expect(history.stdout).not.toContain("secret-fixture-url");
    await expectWrite(cli, calls, ["vacuum", "Test vacuum", "suction", "quiet"], "/plugin/venus/set_iot_action", {
      did: vacuum.mac, cmd: "set_preference", params: [{ ctrltype: 1, value: 1 }],
    });
    await expectWrite(cli, calls, ["vacuum", "Test vacuum", "select-map", "7"], "/plugin/venus/memory_map/current_map", {
      device_id: vacuum.mac, map_id: 7,
    });
  });
});

it("accepts live property and empty service reply shapes", async () => {
  await fixture(async (cli, calls) => {
    const properties = await cli("properties", "get", "Test strip");
    expect(properties.code, properties.stderr).toBe(0);
    expect(JSON.parse(properties.stdout).properties).toEqual([
      { pid: "P1522", pvalue: "6", ts: 7 }, { pid: "P1535", pvalue: null },
    ]);
    expect(properties.stdout).not.toContain("private-fixture-key");
    const details = await cli("details", "Test strip");
    expect(JSON.parse(details.stdout)).toMatchObject({ settings: [{ pid: "P1522", pvalue: "6" }, { pid: "P1535", pvalue: null }] });
    expect((await cli("properties", "get", "Test strip", "P1534")).code).toBe(1);
    expect(JSON.parse((await cli("monitoring", "list")).stdout)).toEqual({ systems: [] });
    expect((await cli("monitoring", "status")).stderr).toContain("No Wyze monitoring systems found");
    expect(calls.every(({ path }) => !path.includes("profile/state-status"))).toBe(true);
    const status = await cli("firmware", "status", "Test plug", "--firmware-version", "1.0.0");
    expect(status.code, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ firmware: null });
  }, { emptyMonitoring: true });
});

it("reads strip effects and guards Music Mode writes", async () => {
  await fixture(async (cli, calls) => {
    const status = await cli("light-effect", "status", "Test strip");
    expect(status.code, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout).properties).toMatchObject([{ pid: "P1522", pvalue: "6" }, { pid: "P1535", pvalue: null }]);
    expect((await cli("light-effect", "set", "Test strip", "flicker", "--direction", "left", "--yes")).code).toBe(1);
    expect((await cli("light-effect", "set", "Test bulb", "water", "--yes")).code).toBe(1);
    await expectWrite(cli, calls,
      ["light-effect", "set", "Test strip", "water", "--music", "--palette", "#123ABC,EE8822", "--direction", "gathered", "--speed", "5", "--sensitivity", "30"],
      "/app/v2/auto/run_action_list",
      { action_list: [{ instance_id: strip.mac, provider_key: strip.product_model, action_key: "set_mesh_property",
        action_params: { list: [{ mac: strip.mac, plist: [
          { pid: "P1522", pvalue: "6" }, { pid: "P1535", pvalue: "1" }, { pid: "P1536", pvalue: "5" },
          { pid: "P1524", pvalue: "30" }, { pid: "P1516", pvalue: "0" }, { pid: "P1525", pvalue: "0" },
          { pid: "P1526", pvalue: "123ABC,EE8822" }, { pid: "P1523", pvalue: "2" }, { pid: "P1508", pvalue: "3" },
        ] }] } }] });
  });
});

it("reads paginated lock history and omits unrelated event fields", async () => {
  await fixture(async (cli, calls) => {
    const args = ["lock", "history", "Test lock", "--read-only", "--from", "2026-12-10", "--to", "2026-12-12", "--count", "5", "--offset", "20"];
    const response = await cli(...args);
    expect(response.code, response.stderr).toBe(0);
    expect(JSON.parse(response.stdout).history).toEqual([{ eventid: 7, time: 1796947200000, priority: 1, detail: { source: 2, left_open_time: 0 } }]);
    expect(response.stdout).not.toContain("private-fixture-details");
    const { method, path } = calls.at(-1)!;
    expect(method).toBe("GET");
    const request = new URL(path, "http://fixture.local");
    expect(request.pathname).toBe("/openapi/v1/safety/family_record");
    expect(Object.fromEntries(request.searchParams)).toMatchObject({
      uuid: "fixture", begin: String(Date.parse("2026-12-10")), end: String(Date.parse("2026-12-12")), limit: "5", offset: "20",
    });
    const invalid = await cli("lock", "history", "Test lock", "--count", "0");
    expect(invalid.code).toBe(1);
    expect(calls.filter((call) => call.path.startsWith("/openapi/v1/safety/family_record?"))).toHaveLength(1);
  });
});
