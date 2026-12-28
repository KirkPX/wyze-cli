import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { ApiClient, type ClientOptions } from "./client.js";
import { ApiError, ConfigError, LoginError, UsageError, rateLimitHint } from "./errors.js";
import { changeHomeRequest, changeMonitoringRequest, homeRequest, lockRequest, signedRequest, type LockRecordsRange, type Service } from "./vendor-services.js";
import { awayRule, propertyValue, scheduleSchema, timerReply, vendorInteger, type PlugSchedule } from "./plug-timing.js";

export const AUTH_URL = "https://auth-prod.api.wyze.com";
export const DEVELOPER_PORTAL = "https://developer-api-console.wyze.com/#/apikey/view";
const namespace = "wyze_developer_api";
const appBody = { app_ver: namespace, app_version: namespace, sc: namespace, sv: namespace };
// The Wyze device endpoints use a different client identifier from token refresh.
const cloudBody = {
  app_ver: "com.hualai.WyzeCam___2.3.69",
  sc: "9f275790cab94a72bd206c8876429f3c",
  sv: "9d74946e652647e9b6c9d59326aef104",
};

export const developerCredentials = z.object({
  email: z.email(),
  password: z.string().min(1),
  keyId: z.string().trim().regex(/^[\x21-\x7e]+$/),
  apiKey: z.string().trim().regex(/^[\x21-\x7e]+$/),
});
export type DeveloperCredentials = z.infer<typeof developerCredentials>;

const savedCredentials = developerCredentials.omit({ password: true }).extend({
  passwordDigest: z.string().regex(/^[a-f0-9]{32}$/),
});

function forStorage({ password, ...fields }: DeveloperCredentials): z.infer<typeof savedCredentials> {
  let passwordDigest = password;
  for (let i = 0; i < 3; i++) passwordDigest = createHash("md5").update(passwordDigest).digest("hex");
  return { ...fields, passwordDigest };
}

const tokenReply = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  user_id: z.string().nullish(),
});

export const sessionSchema = z.object({
  credentials: savedCredentials,
  origin: z.string(),
  phoneId: z.string(),
  tokens: tokenReply,
  accessExpiresAt: z.number().int().positive().optional(),
  refreshExpiresAt: z.number().int().positive().optional(),
});
export type Session = z.infer<typeof sessionSchema>;

const jwtExpiry = z.object({ exp: z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)) });

function tokenExpiry(token: string): number | undefined {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  try {
    // The date schedules renewal. Wyze still decides whether to accept the token.
    const result = jwtExpiry.safeParse(JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")));
    if (result.success) return result.data.exp * 1000;
  } catch {
    // Older, opaque tokens have no readable expiry. Renew on refusal.
  }
  return undefined;
}

function recordExpiry(session: Session): Session {
  const accessExpiresAt = session.accessExpiresAt ?? tokenExpiry(session.tokens.access_token);
  const refreshExpiresAt = session.refreshExpiresAt ?? tokenExpiry(session.tokens.refresh_token);
  if (accessExpiresAt === session.accessExpiresAt && refreshExpiresAt === session.refreshExpiresAt) return session;
  return { ...session, accessExpiresAt, refreshExpiresAt };
}

function hasExpired(expiry?: number): boolean {
  return expiry !== undefined && expiry <= Date.now();
}

const signedNumber = z.union([z.number(), z.string().regex(/^-?\d+(?:\.\d+)?$/).transform(Number)]);
const deviceSettings = z.object({
  ssid: z.string().nullish(),
  rssi: signedNumber.nullish(),
  ip: z.string().nullish(),
  camera_thumbnails: z.object({ thumbnails_url: z.string().nullish() }).nullish(),
  power_switch: z.union([z.number(), z.string(), z.boolean()]).nullish(),
});
const deviceDetails = z.object({
  firmware_ver: z.string().nullish(),
  hardware_ver: z.string().nullish(),
  rssi: signedNumber.nullish(),
  ssid: z.string().nullish(),
  ip: z.string().nullish(),
  device_params: deviceSettings.nullish(),
});
const privateProperty = /(?:password|passphrase|^pwd$|^P1534$|(?:api|secret|access|refresh|auth|private|wifi)[_-]?(?:key|token)|(?:^|[_-])token(?:$|[_-])|credentials?)/i;

const deviceSchema = deviceDetails.extend({
  mac: z.string().trim().min(1),
  parent_device_mac: z.string().trim().nullish(),
  parent_mac: z.string().trim().nullish(),
  nickname: z.string().nullish(),
  product_model: z.string().trim().min(1),
  product_type: z.string().trim().min(1),
  conn_state: z.union([z.number(), z.string(), z.boolean()]).nullish(),
});
const homeSchema = z.object({ device_list: z.array(deviceSchema) });
const groupMember = z.object({ device_mac: z.string().min(1), product_model: z.string().min(1) });
const groupSchema = z.object({
  group_id: vendorInteger, group_type_id: vendorInteger, group_name: z.string().min(1),
  device_list: z.array(groupMember),
});
export type WyzeGroup = z.infer<typeof groupSchema>;
export type GroupMember = z.infer<typeof groupMember>;
export const homeLocation = z.object({
  address1: z.string().min(1), address2: z.string().optional(), city: z.string().min(1),
  state: z.string(), zipcode: z.string(),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
});
const wyzeHome = z.object({
  id: z.string().min(1), name: z.string(), state: z.string().nullish(), devices: z.array(z.string()).nullish(),
  userId: z.string().nullish(), location: homeLocation.nullish(),
});
export type WyzeHome = z.infer<typeof wyzeHome>;
const sceneSetting = z.object({ pid: z.string().regex(/^(?:P3|P15\d{2})$/), pvalue: z.string().max(4096) });
const sceneSettings = z.array(sceneSetting).transform((settings) => settings.filter(({ pid }) => !privateProperty.test(pid)));
const sceneID = z.union([z.string().min(1), vendorInteger.transform(String)]);
const savedScene = z.object({
  scene_id: sceneID, nickname: z.string(),
  device_property_list: z.array(z.object({ device_mac: z.string(), property_list: sceneSettings })),
});
const envelopeSchema = z.object({
  code: z.union([z.string().regex(/^\d+$/), z.number().int()]),
  msg: z.string().nullish(),
  data: z.unknown().optional(),
});
type WyzeDevice = z.infer<typeof deviceSchema>;

export type Device = {
  id: string;
  name: string;
  model: string;
  type: string;
  mac: string | null;
  firmware: string | null;
  signalDbm: number | null;
  address: string | null;
  network: string | null;
  lastSeen: string | null;
  local: "unknown";
  cloud: "online" | "offline" | "unknown";
  power?: "on" | "off";
};

export type DeviceTarget = { device: Device; wireId: string; parentWireId?: string; thumbnailUrl?: string };

type Access = {
  get: () => Session | null;
  save: (session: Session) => void;
  exclusive?: <T>(action: () => Promise<T>) => Promise<T>;
  retryAt?: () => number;
  deferAuth?: (retryAt: number) => void;
};

class ExpiredToken extends Error {}

type SessionEvent = "saved" | "refresh" | "sign-in";

export class WyzeClient {
  private readonly cloud: ApiClient;
  private readonly auth: ApiClient;
  private readonly origin: string;
  private session: Session | null = null;
  private refreshAttempted = false;
  private signInAttempted = false;

  constructor(
    private readonly options: Omit<ClientOptions, "apiKey" | "opaqueErrors">,
    private readonly access: Access,
    private readonly firstSignIn?: () => DeveloperCredentials | undefined,
    private readonly onSession?: (event: SessionEvent) => void,
  ) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
      throw new ConfigError("The Wyze API address requires HTTPS.");
    }
    this.origin = url.origin;
    this.cloud = new ApiClient({ ...options, opaqueErrors: true });
    this.auth = new ApiClient({ ...options, baseUrl: AUTH_URL, opaqueErrors: true, maxRetries: 1 });
  }

  async signIn(credentials: DeveloperCredentials): Promise<Session> {
    return this.login(forStorage(credentials), randomUUID());
  }

  async whoami(): Promise<{ email: string; userId?: string }> {
    await this.listDevices();
    const session = this.session!;
    return { email: session.credentials.email, ...(session.tokens.user_id ? { userId: session.tokens.user_id } : {}) };
  }

  async startPlugSetup(): Promise<string> {
    const reply = await this.call("/app/device/get_binding_token", { sv: "ed703ae6460740b3b3b23e1a0dd47407" });
    return decode(z.object({ binding_token: z.string().regex(/^[!-~]{1,255}$/) }), reply, "setup code").binding_token;
  }

  async checkPlugSetup(bindingToken: string) {
    const reply = await this.call("/app/device/get_binding_result", {
      sv: "e3329c9d80e146f7845aba3b538cad6f",
      binding_token: bindingToken,
    });
    return decode(z.object({
      binding_result: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]),
      device_mac: z.string().nullish(),
    }), reply, "plug setup status");
  }

  async listDevices(): Promise<Device[]> {
    return (await this.inventory()).map(toDevice);
  }

  async resolveDevice(id: string): Promise<DeviceTarget> {
    return (await this.resolveDevices([id]))[0]!;
  }

  async resolveDevices(ids: string[]): Promise<DeviceTarget[]> {
    return selectDevices(await this.inventory(), ids);
  }

  async groups(): Promise<WyzeGroup[]> {
    const reply = await this.call("/app/v2/home_page/get_object_list");
    return decode(z.object({ device_group_list: z.array(groupSchema).nullish() }), reply, "device groups").device_group_list ?? [];
  }

  async createGroup(name: string, type: number, members: GroupMember[]) {
    await this.call("/app/v2/device_group/add", {
      group_type_id: type, group_name: name, logo_data: "", device_list: members, phone_system_type: 2,
      sv: "6f3a70a9805b4182968e686557022f45",
    });
  }

  async changeGroup(group: WyzeGroup, name: string, members: GroupMember[]) {
    await this.call("/app/v2/device_group/set", {
      group_id: group.group_id, group_name: name, logo_data: "", device_list: members, phone_system_type: 2,
      sv: "0c488be804fb44d08999ca5bd45f66b2",
    });
  }

  async removeGroup(group: WyzeGroup) {
    await this.call("/app/v2/device_group/delete", {
      group_id: group.group_id, phone_system_type: 2, sv: "b57ee7d727e34ee387138b35b4818152",
    });
  }

  async renameDevice(target: DeviceTarget, name: string) {
    await this.call("/app/device/set_device_info", {
      device_mac: target.wireId, device_nickname: name, sv: "2f7fc197d0ca49cea262bfe4e01834d7",
    });
  }

  async bluetoothModel(model: "WLPP1CFH") {
    const reply = await this.call("/app/v2/binding_mode/get", { device_model: model, sv: "aa0eb1d397984256a8a4bb958c4d763b" });
    const byte = z.string().regex(/^[0-9a-f]{2}$/i).transform((value) => value.toLowerCase());
    return decode(z.object({ device_mid: byte, device_pid: byte }), reply, "Bluetooth setup model");
  }

  async removeDevice(target: DeviceTarget) {
    await this.call("/app/device/delete_device", {
      device_mac: target.wireId, sv: "54038955508041319fa1055b159a94aa",
    });
  }

  async homes() {
    return this.withSession(async (session) => {
      const { data } = await homeRequest(session, this.options);
      const reply = decode(z.object({
        status: vendorInteger,
        response: z.array(wyzeHome).nullish(),
      }), data, "home list");
      if (reply.status !== 200 || !reply.response) throw new ConfigError("Wyze did not return a home list.");
      return reply.response;
    });
  }

  async changeHome(method: "POST" | "PUT" | "DELETE", body: unknown) {
    await this.withSession(async (session) => {
      const { data } = await changeHomeRequest(session, this.options, method, body);
      const { status } = decode(z.object({ status: vendorInteger }), data, "home change");
      if (status === 401) throw new ExpiredToken();
      if (status !== 200 && status !== 201) throw new ConfigError(`Wyze rejected the home change with status ${status}.`);
    });
  }

  async rooms() {
    // The Sense setup screen sends the Android PlatformKit request fields.
    const appName = "com.hualai";
    const appVersion = "2.22.21";
    const reply = await this.call("/app/v2/room/get_list", {
      sc: "a626948714654991afd3c0dbd7cdb901",
      sv: "3d212102eb5c48848d6cbc961a8277b3",
      phone_system_type: "2",
      app_ver: `${appName}___${appVersion}`,
      app_name: appName,
      app_version: appVersion,
    }, {
      "Content-Type": "application/json; charset=utf-8",
      "User-Agent": `wyze_android/${appVersion}`,
    });
    return decode(z.object({ room_list: z.array(z.object({
      room_id: sceneID, room_name: z.string(), device_mac_list: z.array(z.string()).nullish(),
    })) }), reply, "Sense rooms").room_list;
  }

  async changeRoom(action: "create" | "delete" | "assign", id: string, target?: DeviceTarget) {
    const operations = {
      create: ["add", "c8db945e9a6c47e1b1ddcbff84889528"],
      delete: ["delete", "7eac89998d5146b0b1919da25ae4fe00"],
      assign: ["add_device_list", "03d0a42047a54d1fa8114bbd9c4a8884"],
    };
    const [route, sv] = operations[action];
    const body = action === "create" ? { room_name: id } : { room_id: id };
    await this.call(`/app/v2/room/${route}`, { ...body, sv, ...(target ? { device_mac_list: [target.wireId] } : {}) });
  }

  async lightScenes(target: DeviceTarget) {
    const defaults = await this.call("/app/v2/default_scene/get_list", {
      sv: "6f6fedf4069c4f1499beec2a1a5f24b5", device_model: "WLPA19C",
    });
    const custom = await this.call("/app/v2/instance_scene/get_device_list", {
      sv: "9d2a9e414dbf479689af9ffef53719b4", instance: { instance_id: target.wireId, instance_type: "1" },
    });
    return {
      presets: decode(z.object({ default_scene_list: z.array(z.object({
        scene_id: sceneID, scene_name: z.string(),
        scene_property_list: z.array(z.object({ property_list: sceneSettings })).min(1),
      })) }), defaults, "default light scenes").default_scene_list,
      saved: decode(z.object({ list: z.array(savedScene) }), custom, "saved light scenes").list,
    };
  }

  async changeLightScene(target: DeviceTarget, action: "create" | "replace" | "delete", name: string, id?: string) {
    if (action === "delete") {
      await this.call("/app/v2/instance_scene/delete", { sv: "b8cab629f94548dd9426d5c2cc89214c", scene_id: id });
      return;
    }
    const current = await this.properties(target, ["P3", "P1501", "P1502", "P1507", "P1508", "P1522", "P1523", "P1524", "P1525", "P1526"]);
    const property_list = current.flatMap(({ pid, pvalue }) => pvalue == null ? [] : [{ pid, pvalue: String(pvalue) }]);
    if (!property_list.length) throw new ConfigError("Wyze did not return light settings to save.");
    const payload = { nickname: name, device_property_list: [{ device_mac: target.wireId, property_list }] };
    if (action === "create") {
      await this.call("/app/v2/instance_scene/add_device_list", {
        ...payload, sv: "0d90069940924570ae474a8b0f73c333", instance_id: target.wireId, instance_type: 1,
      });
      return;
    }
    await this.call("/app/v2/instance_scene/set_device_list", { ...payload, sv: "b6c46971bfed4ed49ad3101c0935466b", scene_id: id });
  }

  async monitoringSystems() {
    const data = await this.signedData("membership", "/platform/v2/membership/get_plan_binding_list_by_user", {
      method: "GET", params: { group_id: "hms" },
    });
    const id = z.object({ device_id: z.string().optional(), deviceId: z.string().optional() });
    const binding = z.object({ device_list: z.array(id).optional(), deviceList: z.array(id).optional() });
    const response = decode(z.union([
      z.tuple([]),
      z.object({ binding_list: z.array(binding) }),
      z.object({ bindingList: z.array(binding) }),
    ]), data, "monitoring plans");
    if (Array.isArray(response)) return [];
    const systems = ("binding_list" in response ? response.binding_list : response.bindingList)
      .flatMap((item) => item.device_list ?? item.deviceList ?? []);
    return [...new Set(systems.map((item) => item.device_id ?? item.deviceId).filter((item): item is string => Boolean(item)))];
  }

  async monitoringStatus(id: string) {
    return this.withSession(async (session) => {
      const { data } = await signedRequest(session, "hms", "/api/v1/monitoring/v1/profile/state-status", this.options, {
        method: "GET", params: { hms_id: id },
      });
      const reply = decode(z.object({ status: vendorInteger, message: z.enum(["home", "away", "disarm", "disarmed"]) }), data, "monitoring status");
      if (reply.status !== 200) throw new ConfigError("Wyze rejected the monitoring status request.");
      return reply.message === "disarmed" ? "disarm" : reply.message;
    });
  }

  async changeMonitoring(id: string, mode: "home" | "away" | "disarm" | "cancel-alarm") {
    await this.withSession(async (session) => {
      const { data, status: httpStatus } = await changeMonitoringRequest(session, this.options, id, mode);
      if (httpStatus === 204) return;
      const { status } = decode(z.object({ status: vendorInteger }), data, "monitoring change");
      if (status === 401) throw new ExpiredToken();
      if (status !== 200) throw new ConfigError(`Wyze rejected the monitoring change with status ${status}.`);
    });
  }

  async sharingAccounts() {
    const shared = await this.call("/app/v2/share_user/get_list", { sv: "d6558af38ad24e6ca3991368487020f2" });
    const invited = await this.call("/app/v2/invite_user/get_list", { sv: "061d8e7375b4436995185520b4fb345d" });
    const devices = z.array(z.object({ device_mac: z.string().min(1), device_share_state: z.union([z.string(), z.number()]).optional() }));
    return {
      shared: decode(z.object({ share_user_list: z.array(z.object({
        share_user_name: z.string(), share_user_nickname: z.string().nullish(), share_device_list: devices,
      })) }), shared, "shared users").share_user_list,
      invited: decode(z.object({ invite_user_list: z.array(z.object({
        invite_user_name: z.string(), invite_device_list: devices,
      })) }), invited, "invited users").invite_user_list,
    };
  }

  async sharingInbox() {
    const reply = await this.call("/app/device/get_share_info_list", {
      sv: "47fb18480d784f09a69f2a82f7394ebd",
      begin_time: 1_499_735_488_000, end_time: Date.now(), nums: 50, order_by: 2, type: 0, device_mac: "",
    });
    return decode(z.object({ share_info_list: z.array(z.object({
      share_id: vendorInteger, share_device_mac: z.string(), share_device_nickname: z.string().nullish(),
      share_user_name: z.string().nullish(), share_result: vendorInteger.nullish(),
    })) }), reply, "sharing inbox").share_info_list;
  }

  async answerShare(id: number, action: "accept" | "decline" | "cancel") {
    if (action === "cancel") {
      await this.call("/app/device/delete_share_info", { sv: "ef67e2e5ca3f49698abf10c55fdcfaf2", share_id: [id] });
      return;
    }
    await this.call("/app/device/accept_share_device", { sv: "c26ca972e04a4e64b623d9ea5b8431e3", share_id: id, accept_share: action === "accept" ? 1 : 2 });
  }

  async changeSharing(target: DeviceTarget, action: "add" | "invite" | "revoke", user: string) {
    const body = { device_mac: target.wireId };
    if (action === "invite") {
      await this.call("/app/user/invite_other_user", { ...body, invited_email: user, sv: "d68c02fabf264b3d925e7f52a08f3317" });
      return;
    }
    const route = action === "add" ? "share_device" : "delete_device_user";
    const sv = action === "add" ? "a0d8d4fcaf524ba7b941200bc2dbddca" : "9409240b12db4dad8db0430683ba6378";
    await this.call(`/app/device/${route}`, { ...body, user_name: user, sv });
  }

  async signedData(service: Service, route: string, input: Parameters<typeof signedRequest>[4]) {
    return this.withSession(async (session) => {
      const { data } = await signedRequest(session, service, route, this.options, input);
      const response = decode(z.object({
        code: vendorInteger.optional(), errorCode: vendorInteger.optional(), data: z.json().optional(),
      }), data, `${service} service`);
      const code = response.code ?? response.errorCode;
      if (code === 2001) throw new ExpiredToken();
      if (code !== 1 && code !== 0) throw new ConfigError(`Wyze rejected the ${service} request${code === undefined ? "" : ` with code ${code}`}.`);
      return response.data;
    });
  }

  async cameraStream(target: DeviceTarget, substream: boolean) {
    const data = await this.signedData("camera", "/app/v4/camera/get-streams", {
      method: "POST", body: { device_list: [{
        device_id: target.wireId, device_model: target.device.model, provider: "webrtc",
        parameters: { use_trickle: true, ...(substream ? { sub_stream: true } : {}) },
      }] },
    });
    const urls = z.union([z.string(), z.array(z.string())]);
    const ice = z.object({ url: urls.optional(), urls: urls.optional(), username: z.string().optional(), credential: z.string().optional() });
    const connection = z.object({ signaling_url: z.string().min(1), ice_servers: z.array(ice).optional() });
    const shape = z.union([connection, z.object({ params: connection })]);
    const reply = decode(z.union([shape, z.array(shape).length(1)]), data, "camera live feed");
    const item = Array.isArray(reply) ? reply[0]! : reply;
    return "params" in item ? item.params : item;
  }

  async lock(target: DeviceTarget, action?: "remoteLock" | "remoteUnlock") {
    return this.withSession(async (session) => {
      const { data } = await lockRequest(session, this.options, lockId(target), action);
      const device = z.object({
        switch_state: vendorInteger.nullish(), open_close_state: vendorInteger.nullish(), power: vendorInteger.nullish(),
        locker_status: z.object({ hardlock: signedNumber.nullish(), door: vendorInteger.nullish() }).nullish(),
      });
      const response = decode(z.object({
        code: vendorInteger.optional(), errorCode: vendorInteger.optional(), device: device.nullish(),
        data: z.object({ device: device.nullish() }).nullish(),
      }), data, "lock service");
      const code = response.code ?? response.errorCode;
      if (code === 2001) throw new ExpiredToken();
      if (code !== 0 && code !== 1 && !(code === undefined && !action && response.device)) {
        throw new ConfigError("Wyze rejected the lock request.");
      }
      if (action) return;
      const state = response.device ?? response.data?.device;
      if (!state) throw new ConfigError("Wyze did not return lock details.");
      return state;
    });
  }

  async lockRecords(target: DeviceTarget, range: LockRecordsRange) {
    return this.withSession(async (session) => {
      const { data } = await lockRequest(session, this.options, lockId(target), range);
      const activity = z.object({
        eventid: vendorInteger, time: vendorInteger, priority: vendorInteger.nullish(),
        detail: z.object({ source: vendorInteger.nullish(), left_open_time: vendorInteger.nullish() }).nullish(),
      });
      const reply = decode(z.object({
        code: vendorInteger.optional(), errorCode: vendorInteger.optional(),
        family_record: z.array(activity).optional(), data: z.object({ family_record: z.array(activity).optional() }).nullish(),
      }), data, "lock activity");
      const code = reply.code ?? reply.errorCode;
      if (code === 2001) throw new ExpiredToken();
      const records = reply.family_record ?? reply.data?.family_record;
      if (!records || (code !== undefined && code !== 1 && code !== 0)) throw new ConfigError("Wyze did not return lock activity.");
      return records;
    });
  }

  async sensorState(target: DeviceTarget) {
    const shape = z.object({
      open_close_state: vendorInteger.nullish(), motion_state: vendorInteger.nullish(),
      battery: vendorInteger.nullish(), temperature: signedNumber.nullish(), humidity: signedNumber.nullish(),
      power_state: vendorInteger.nullish(),
    });
    const reply = await this.call("/app/v2/device/get_device_Info", {
      device_mac: target.wireId, device_model: target.device.model, sv: "81d1abc794ba45a39fdd21233d621e84",
    });
    const fields = decode(shape.extend({ device_params: shape.nullish() }), reply, "sensor state");
    const { device_params, ...state } = fields;
    return { ...state, ...device_params };
  }

  async events(opts: { begin: number; end: number; count: number; devices: string[]; values: number[]; tags: number[]; oldest: boolean }) {
    const reply = await this.call("/app/v2/device/get_event_list", {
      sv: "bdcb412e230049c0be0916e75022d3f3", count: opts.count, event_type: "1",
      device_mac_list: opts.devices, event_value_list: opts.values, event_tag_list: opts.tags,
      order_by: opts.oldest ? 1 : 2, begin_time: opts.begin, end_time: opts.end,
    });
    const identifier = z.union([z.string().min(1), z.number().int().transform(String)]);
    return decode(z.object({
      event_list: z.array(z.object({
        event_id: identifier, device_mac: z.string(), event_ts: vendorInteger,
        event_category: vendorInteger.nullish(), event_value: z.union([z.string(), z.number()]).nullish(),
        tag_list: z.array(vendorInteger).nullish(), read_state: vendorInteger.nullish(),
        file_list: z.array(z.object({ file_id: identifier.optional(), type: vendorInteger, url: z.string().nullish() })).nullish(),
      })),
    }), reply, "event list").event_list;
  }

  async markEvent(target: DeviceTarget, eventId: string, read: boolean) {
    await this.call("/app/v2/device_event/set_read_state_list", {
      sv: "1e9a7d77786f4751b490277dc3cfa7b5", read_state: read ? 1 : 0,
      event_list: [{ device_mac: target.wireId, event_id_list: [eventId], event_type: 1 }],
    });
  }

  async usage(wireId: string, startMs: number, endMs: number): Promise<unknown> {
    return this.call("/app/v2/plug/usage_record_list", {
      device_mac: wireId, date_begin: startMs, date_end: endMs,
      sv: "17eff072fba0469a800502cab514412e",
    });
  }

  async timer(target: DeviceTarget) {
    const reply = await this.call("/app/v2/device/timer/get", {
      device_mac: target.wireId, action_type: 1, sv: "ddd49252f61944dc9c46d1a770a5980f",
    });
    return reply === null ? null : decode(timerReply, reply, "plug timer");
  }

  async setTimer(target: DeviceTarget, state: "on" | "off", seconds: number) {
    await this.call("/app/v2/device/timer/set", {
      device_mac: target.wireId, action_type: 1, action_value: state === "on" ? 1 : 0,
      delay_time: seconds, plan_execute_ts: Date.now() + seconds * 1000,
      sv: "1b3e8bfc7f654e1eaddf8db22090034f",
    });
  }

  async cancelTimer(target: DeviceTarget) {
    await this.call("/app/v2/device/timer/cancel", {
      device_mac: target.wireId, action_type: 1, sv: "8670b7ddb88845468b77ef4d383bfd59",
    });
  }

  async setAwayMode(target: DeviceTarget, enabled: boolean) {
    if (enabled) {
      await this.runDeviceAction(target, "switch_rule", { rule: awayRule() });
    } else {
      await this.setProperty(target, "P1614", "0");
    }
  }

  async metadata(target: DeviceTarget) {
    const reply = await this.call("/app/v2/device/get_device_Info", {
      device_mac: target.wireId, device_model: target.device.model,
      sv: "81d1abc794ba45a39fdd21233d621e84",
    });
    return decode(deviceDetails, reply, "device details");
  }

  async details(target: DeviceTarget) {
    const metadata = await this.metadata(target);
    const properties = await this.properties(target);
    const signalProperty = signedNumber.safeParse(properties.find(({ pid }) => pid === "P1612")?.pvalue);
    return {
      ...target.device,
      firmware: metadata.firmware_ver ?? target.device.firmware,
      hardware: metadata.hardware_ver ?? null,
      signalDbm: metadata.device_params?.rssi ?? metadata.rssi ?? (signalProperty.success ? signalProperty.data : target.device.signalDbm),
      address: chooseAddress(metadata.device_params?.ip ?? metadata.ip) ?? target.device.address,
      network: metadata.device_params?.ssid ?? metadata.ssid ?? target.device.network,
      settings: properties,
    };
  }

  async properties(target: DeviceTarget, ids: string[] = []) {
    const reply = await this.call("/app/v2/device/get_property_list", {
      device_mac: target.wireId, device_model: target.device.model, target_pid_list: ids,
      sv: "1df2807c63254e16a06213323fe8dec8",
    });
    const fields = z.object({ pid: z.string(), ts: vendorInteger.nullish() });
    const row = z.union([
      fields.extend({ pvalue: propertyValue }),
      fields.extend({ value: propertyValue }).transform(({ value, ...rest }) => ({ ...rest, pvalue: value })),
    ]);
    return decode(z.object({ property_list: z.array(row) }), reply, "device property list").property_list
      .filter(({ pid }) => !privateProperty.test(pid) && (ids.length === 0 || ids.includes(pid)));
  }

  async setProperty(target: DeviceTarget, pid: string, value: string) {
    await this.call("/app/v2/device/set_property", {
      device_mac: target.wireId, device_model: target.device.model, pid, pvalue: value,
      sv: "44b6d5640c4d4978baba65c8ab9a6d6e",
    });
  }

  async setProperties(target: DeviceTarget, properties: { pid: string; pvalue: string }[]) {
    await this.call("/app/v2/device/set_property_list", {
      device_mac: target.wireId, device_model: target.device.model, property_list: properties,
      sv: "a8290b86080a481982b97045b8710611",
    });
  }

  async schedules(target: DeviceTarget) {
    const reply = await this.call("/app/v2/auto/get_auto_list", {
      auto_type: 1, instance_id: target.wireId, sv: "b0a5f113857a493ba5878c3c890a3306",
    });
    return decode(z.object({ auto_list: z.array(scheduleSchema) }), reply, "plug schedule list").auto_list;
  }

  async saveSchedule(target: DeviceTarget, schedule: PlugSchedule) {
    const operation = schedule.auto_id === undefined ? "add" : "set";
    await this.call(`/app/v2/auto/${operation}_auto_list`, {
      sv: "1c3ee7218ca44fd6815468452c1c26bf",
      auto_list: [{
        ...schedule, auto_type: 1, auto_source_type: 1,
        action_list: schedule.action_list.map((action) => ({
          ...action, instance_id: target.wireId, provider_key: target.device.model,
        })),
      }],
    });
  }

  async deleteSchedule(target: DeviceTarget, id: string) {
    await this.call("/app/v2/auto/delete_auto_list", {
      auto_ids: [id], auto_type: 1, provider_key: target.device.model, instance_Id: target.wireId,
      sv: "6fd983be53104d74af501fdaa543913b",
    });
  }

  async setLightProperties(targets: DeviceTarget[], properties: { pid: string; pvalue: string }[]) {
    const mesh = targets.filter((target) => isMeshLight(target.device));
    const regular = targets.filter((target) => !isMeshLight(target.device));
    if (mesh.length) {
      await this.call("/app/v2/auto/run_action_list", {
        sv: "5e02224ae0c64d328154737602d28833",
        action_list: mesh.map((target) => ({
          instance_id: target.wireId, provider_key: target.device.model, action_key: "set_mesh_property",
          action_params: { list: [{ mac: target.wireId, plist: properties }] },
        })),
      });
    }
    for (const target of regular) {
      for (const { pid, pvalue } of properties) await this.setProperty(target, pid, pvalue);
    }
  }

  async groupPower(group: WyzeGroup, state: "on" | "off") {
    await this.call("/app/v2/device_group/set_property_list", {
      sv: "d4ecce4a0ee14104b8dfd64c1c34d66a",
      group_id: group.group_id, property_list: [{ pid: "P3", pvalue: state === "on" ? "1" : "0" }],
    });
  }

  async runDeviceAction(target: DeviceTarget, action: string, params: Record<string, unknown> = {}) {
    await this.call("/app/v2/auto/run_action", {
      instance_id: target.wireId, provider_key: target.device.model, action_key: action,
      action_params: params, custom_string: "", sv: "011a6b42d80a4f32b4cc24bb721c9c96",
    });
  }

  async setPower(id: string, power: "on" | "off", beforeWrite: (device: Device) => Promise<boolean>): Promise<void> {
    const target = await this.resolveDevice(id);
    const wanted = target.device;
    const type = wanted.type.toLowerCase();
    const plug = type === "plug";
    if (!plug && !["meshlight", "light", "lightstrip"].includes(type)) {
      throw new UsageError(`Power control is not available for Wyze ${wanted.type} devices.`);
    }
    if (!(await beforeWrite(wanted))) return;
    if (plug) {
      await this.setProperty(target, "P3", power === "on" ? "1" : "0");
      return;
    }
    await this.runDeviceAction(target, `power_${power}`);
  }

  private async inventory(): Promise<WyzeDevice[]> {
    return decode(homeSchema, await this.call("/app/v2/home_page/get_object_list"), "device list").device_list;
  }

  private call(path: string, body: Record<string, unknown> = {}, headers?: Record<string, string>) {
    return this.withSession((session) => this.cloudCall(path, session, body, headers));
  }

  private async withSession<T>(operation: (session: Session) => Promise<T>): Promise<T> {
    const session = await this.getSession();
    this.session = session;
    try {
      return await operation(session);
    } catch (error) {
      if (!isExpired(error)) throw error;
    }
    this.session = await this.renew(session);
    try {
      return await operation(this.session);
    } catch (error) {
      if (isExpired(error)) throw sessionRefused();
      throw error;
    }
  }

  private async getSession(): Promise<Session> {
    if (this.session && !hasExpired(this.session.accessExpiresAt)) return this.session;
    const saved = this.access.get();
    if (saved) {
      this.checkOrigin(saved);
      if (recordExpiry(saved) === saved && !hasExpired(saved.accessExpiresAt)) {
        this.onSession?.("saved");
        return saved;
      }
    }
    return this.renew();
  }

  private async renew(rejected?: Session): Promise<Session> {
    const run = async () => {
      const saved = this.access.get();
      const inUse = rejected ?? this.session;
      if (inUse && ((!saved && this.access.exclusive) || (saved && saved.credentials.email !== inUse.credentials.email))) {
        throw new LoginError("The saved Wyze account changed during this command.", "Run the command again.");
      }
      const previous = saved ?? inUse;
      const old = previous ? recordExpiry(previous) : null;
      if (old) {
        this.checkOrigin(old);
        if (old.tokens.access_token !== rejected?.tokens.access_token && !hasExpired(old.accessExpiresAt)) {
          if (old !== previous) this.access.save(old);
          this.onSession?.("saved");
          return old;
        }
      }
      const firstSignIn = old ? undefined : this.firstSignIn?.();
      const credentials = old?.credentials ?? (firstSignIn && forStorage(firstSignIn));
      if (!credentials) throw new LoginError("Not signed in.", "Run `wyze login`.");
      let next: Session | undefined;
      if (old && !hasExpired(old.refreshExpiresAt)) {
        if (this.refreshAttempted) throw sessionRefused();
        this.checkAuthRetry();
        this.refreshAttempted = true;
        this.onSession?.("refresh");
        try {
          const data = await this.cloud.request("/app/user/refresh_token", {
            method: "POST",
            body: { ...appBody, phone_id: namespace, refresh_token: old.tokens.refresh_token, ts: Date.now() },
          });
          const tokens = decode(tokenReply, unwrap(data.data, "session refresh", true), "session refresh");
          next = recordExpiry({ credentials, origin: old.origin, phoneId: old.phoneId,
            tokens: { ...tokens, user_id: tokens.user_id ?? old.tokens.user_id } });
        } catch (error) {
          this.recordAuthThrottle(error);
          if (!isExpired(error)) throw error;
        }
      }
      next ??= await this.login(credentials, old?.phoneId ?? randomUUID());
      this.access.save(next);
      return next;
    };
    return this.access.exclusive ? this.access.exclusive(run) : run();
  }

  private async login(credentials: Session["credentials"], phoneId: string): Promise<Session> {
    if (this.signInAttempted) throw sessionRefused();
    this.checkAuthRetry();
    this.signInAttempted = true;
    this.onSession?.("sign-in");
    const timestamp = String(Date.now());
    let data: unknown;
    try {
      ({ data } = await this.auth.request("/api/user/login", {
        method: "POST",
        headers: { keyid: credentials.keyId, apikey: credentials.apiKey },
        body: { email: credentials.email, password: credentials.passwordDigest, nonce: timestamp },
      }));
    } catch (error) {
      this.recordAuthThrottle(error);
      if (error instanceof ApiError && [400, 401, 403].includes(error.status)) throw loginRefused();
      throw error;
    }
    const tokens = tokenReply.safeParse(data);
    if (!tokens.success) throw loginRefused();
    return recordExpiry({ credentials, origin: this.origin, phoneId, tokens: tokens.data });
  }

  private checkAuthRetry(): void {
    const retryAt = this.access.retryAt?.() ?? 0;
    if (retryAt > Date.now()) throw new LoginError("Wyze is limiting sign-in requests.", rateLimitHint(retryAt));
  }

  private recordAuthThrottle(error: unknown): void {
    if (error instanceof ApiError && error.retryAt !== undefined && error.retryAt > Date.now()) {
      this.access.deferAuth?.(error.retryAt);
    }
  }

  private checkOrigin(session: Session): void {
    if (session.origin !== this.origin) {
      throw new ConfigError("The Wyze API address has changed since sign-in.", "Restore the original address or run `wyze login --force`.");
    }
  }

  private async cloudCall(path: string, session: Session, body: Record<string, unknown>, headers?: Record<string, string>): Promise<unknown> {
    const response = await this.cloud.request(path, {
      method: "POST",
      headers,
      body: { ...cloudBody, phone_id: session.phoneId, access_token: session.tokens.access_token, ts: Date.now(), ...body },
    });
    return unwrap(response.data, path);
  }
}

function sessionRefused(): LoginError {
  return new LoginError("Wyze refused the renewed session.", "Try again later. Run `wyze login --force` if the problem continues.");
}

function loginRefused(): LoginError {
  return new LoginError("Wyze refused the developer sign-in.", `Check the account email and password, then check the Key ID and API key at ${DEVELOPER_PORTAL}.`);
}

function decode<T>(schema: z.ZodType<T>, value: unknown, operation: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.join(".");
  throw new ConfigError(`Wyze returned an unexpected ${operation} reply${field ? ` at "${field}"` : ""}.`);
}

function unwrap(value: unknown, operation: string, refresh = false): unknown {
  const result = decode(envelopeSchema, value, operation);
  const code = Number(result.code);
  if (code === 2001 || (refresh && code === 2002) || /^(?:AccessTokenError|RefreshTokenError|access token is error)$/i.test(result.msg ?? "")) {
    throw new ExpiredToken(`Wyze declined the session during ${operation}.`);
  }
  if (code !== 1) {
    throw new ApiError({ operation, status: 200, statusText: "Wyze response", safeDetail: `Wyze returned code ${code}.` });
  }
  return result.data;
}

function isExpired(error: unknown): boolean {
  return error instanceof ExpiredToken || (error instanceof ApiError && error.status === 401);
}

function macOf(id: string): string | null {
  const hex = id.replace(/[:-]/g, "");
  return /^[0-9a-f]{12}$/i.test(hex) ? hex.toLowerCase().match(/../g)!.join(":") : null;
}

function switchState(value: WyzeDevice["conn_state"]): boolean | null {
  if (value === 1 || value === "1" || value === true) return true;
  if (value === 0 || value === "0" || value === false) return false;
  return null;
}

function chooseAddress(value: string | null | undefined): string | null {
  return value && isIP(value) ? value : null;
}

export function validatePropertyId(pid: string): void {
  if (!/^[a-z0-9][a-z0-9_.:-]{0,63}$/i.test(pid) || privateProperty.test(pid)) {
    throw new UsageError("Enter a Wyze property ID, such as P13.");
  }
}

function toDevice(raw: WyzeDevice): Device {
  const mac = macOf(raw.mac);
  const id = mac ?? raw.mac;
  const connected = switchState(raw.conn_state);
  const power = switchState(raw.device_params?.power_switch);
  return {
    id, mac, name: raw.nickname?.trim() || id, model: raw.product_model, type: raw.product_type, local: "unknown",
    address: chooseAddress(raw.device_params?.ip ?? raw.ip),
    network: raw.device_params?.ssid ?? raw.ssid ?? null,
    lastSeen: null,
    firmware: raw.firmware_ver ?? null,
    signalDbm: raw.device_params?.rssi ?? raw.rssi ?? null,
    cloud: connected === true ? "online" : connected === false ? "offline" : "unknown",
    ...(power === null ? {} : { power: power ? "on" as const : "off" as const }),
  };
}

function selectDevices(devices: WyzeDevice[], ids: string[]): DeviceTarget[] {
  const view = devices.map(toDevice);
  return ids.map((id) => {
    const device = selectDevice(view, id);
    const raw = devices[view.indexOf(device)]!;
    return {
      device, wireId: raw.mac, parentWireId: raw.parent_device_mac || raw.parent_mac || undefined,
      thumbnailUrl: raw.device_params?.camera_thumbnails?.thumbnails_url ?? undefined,
    };
  });
}

function lockId(target: DeviceTarget) {
  const prefix = `${target.device.model}.`;
  return target.wireId.startsWith(prefix) ? target.wireId.slice(prefix.length) : target.wireId;
}

export function isMeshLight(device: Device) {
  return ["meshlight", "lightstrip"].includes(device.type.toLowerCase()) || ["WLPA19C", "HL_LSL", "HL_LSLP"].includes(device.model.toUpperCase());
}

export function selectDevice(devices: Device[], value: string): Device {
  const lookup = value.trim().toLowerCase();
  const searchedMac = macOf(lookup);
  const ids = devices.filter((d) => d.id.toLowerCase() === lookup || d.address?.toLowerCase() === lookup || (searchedMac && d.mac === searchedMac));
  if (ids.length > 1) throw new UsageError("Wyze returned the same ID for more than one device.");
  if (ids[0]) return ids[0];
  const names = devices.filter((d) => d.name.toLowerCase() === lookup);
  if (names.length > 1) throw new UsageError("More than one Wyze device has that name.", "Run `wyze devices` and use the device ID.");
  if (!names[0]) throw new UsageError("No Wyze device matches that name or ID.", "Run `wyze devices` to see your devices.");
  return names[0];
}
