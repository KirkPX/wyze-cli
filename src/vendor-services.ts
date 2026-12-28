import { createHash, createHmac } from "node:crypto";
import { ApiClient, type ClientOptions, type RequestMethod } from "./client.js";
import type { Session } from "./wyze.js";

const olive = { appId: "9319141212m2ik", salt: "wyze_app_secret_key_132" };
const venus = { appId: "venp_4c30f812828de875", salt: "CVCSNoa0ALsNEpgKls6ybVTVOmGzFoiq" };
const services = {
  sirius: { origin: "https://wyze-sirius-service.wyzecam.com", ...olive },
  earth: { origin: "https://wyze-earth-service.wyzecam.com", ...olive },
  venus: { origin: "https://wyze-venus-service-vn.wyzecam.com", ...venus },
  scale: { origin: "https://wyze-scale-service.wyzecam.com", ...olive },
  hms: { origin: "https://hms.api.wyze.com", ...olive },
  membership: { origin: "https://wyze-membership-service.wyzecam.com", ...olive },
  firmware: { origin: "https://wyze-upgrade-service.wyzecam.com", ...olive },
  vacuumFirmware: { origin: "https://wyze-upgrade-service.wyzecam.com", ...venus },
  camera: { origin: "https://app.wyzecam.com", appId: "strv_e7f78e9e7738dc50", salt: "gbJojEBViLklgwyyDikx5ztSvKBXI5oU",
    appInfo: "wyze_web_2.3.1" },
} as const;
export type Service = keyof typeof services;

type NetworkOptions = Pick<ClientOptions, "timeoutMs" | "onRetry">;
type Params = Record<string, string | number>;
const md5 = (text: string) => createHash("md5").update(text).digest("hex");
const querySignatureInput = (params: Params) => Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");

export async function signedRequest(
  session: Session,
  service: Service,
  route: string,
  opts: NetworkOptions,
  input: { method: RequestMethod; params?: Params; body?: Record<string, unknown> }
) {
  const { origin, appId, salt } = services[service];
  const nonce = String(Date.now());
  const isRead = input.method === "GET";
  const params = isRead ? { ...input.params, nonce } : input.params;
  const body = isRead ? undefined : { ...input.body, nonce };
  const message = isRead ? querySignatureInput(params!) : JSON.stringify(body);
  const token = session.tokens.access_token;
  const signature = createHmac("md5", md5(token + salt)).update(message).digest("hex");
  return new ApiClient({ ...opts, baseUrl: origin, opaqueErrors: true }).request(route, {
    method: input.method, params, body,
    headers: {
      appid: appId, appinfo: service === "camera" ? services.camera.appInfo : "wyze_android_2.19.14", phoneid: session.phoneId,
      access_token: token, signature2: signature, requestid: md5(md5(nonce)),
      ...(service === "hms" || service === "camera" ? { Authorization: token } : {}),
    },
  });
}

export async function homeRequest(session: Session, opts: NetworkOptions) {
  return new ApiClient({ ...opts, baseUrl: services.hms.origin, opaqueErrors: true }).request("/api/v1/home-hub/spaces", {
    headers: { Authorization: session.tokens.access_token },
  });
}

export async function changeHomeRequest(session: Session, opts: NetworkOptions, method: "POST" | "PUT" | "DELETE", body: unknown) {
  const token = session.tokens.access_token;
  const headers: Record<string, string> = { Authorization: token };
  if (method !== "POST") {
    Object.assign(headers, {
      appid: olive.appId, appinfo: "wyze_android_2.19.14", phoneid: session.phoneId, access_token: token,
      requestid: md5(md5(String(Date.now()))),
      signature2: createHmac("md5", md5(token + olive.salt)).update(JSON.stringify(body)).digest("hex"),
    });
  }
  return new ApiClient({ ...opts, baseUrl: services.hms.origin, opaqueErrors: true })
    .request("/api/v1/home-hub/spaces", { method, body, headers });
}

export async function changeMonitoringRequest(
  session: Session, opts: NetworkOptions, hmsId: string, mode: "home" | "away" | "disarm" | "cancel-alarm"
) {
  const token = session.tokens.access_token;
  const client = new ApiClient({ ...opts, baseUrl: services.hms.origin, opaqueErrors: true });
  if (mode === "cancel-alarm") {
    return client.request("/api/v1/reme-alarm", {
      method: "DELETE", headers: { Authorization: token }, body: { hms_id: hmsId, remediation_id: "emergency" },
    });
  }
  const body = [{ state: "home", active: mode === "home" }, { state: "away", active: mode === "away" }];
  const signature = createHmac("md5", md5(token + olive.salt)).update(JSON.stringify(body)).digest("hex");
  return client.request("/api/v1/monitoring/v1/profile/active", {
    method: "PATCH", params: { hms_id: hmsId }, body,
    headers: { Authorization: token, appid: olive.appId, appinfo: "wyze_android_2.19.14", phoneid: session.phoneId,
      access_token: token, signature2: signature, requestid: md5(md5(String(Date.now()))) },
  });
}

const ford = {
  origin: "https://yd-saas-toc.wyzecam.com", appKey: "275965684684dbdaf29a0ed9",
  salt: "4deekof1ba311c5c33a9cb8e12787e8c",
} as const;

export type LockRecordsRange = { begin: number; end: number; limit: number; offset: number };

export async function lockRequest(session: Session, opts: NetworkOptions, id: string, operation?: "remoteLock" | "remoteUnlock" | LockRecordsRange) {
  const action = typeof operation === "string" ? operation : undefined;
  const records = typeof operation === "object" ? operation : undefined;
  const method = action ? "POST" : "GET";
  const route = action ? "/openapi/lock/v1/control" : records ? "/openapi/v1/safety/family_record" : "/openapi/lock/v1/info";
  const common = { key: ford.appKey, timestamp: String(Date.now()), uuid: id };
  const payload = action ? { ...common, action, accessToken: session.tokens.access_token }
    : { ...common, ...(records ?? { with_keypad: 1 }), access_token: session.tokens.access_token };
  // Ford signs the entire request string after form escaping.
  const unsigned = `${method.toLowerCase()}${route}${querySignatureInput(payload)}${ford.salt}`;
  const encoded = encodeURIComponent(unsigned).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, "+");
  const signature = md5(encoded);
  return new ApiClient({ ...opts, baseUrl: ford.origin, opaqueErrors: true }).request(route, {
    method, params: action ? undefined : { ...payload, sign: signature }, body: action ? { ...payload, sign: signature } : undefined,
    headers: { appVer: "And-2.19.14", language: "en_US" },
  });
}
