import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const distIndex = path.resolve(import.meta.dirname ?? ".", "../dist/index.js");

const dirs: string[] = [];
function tempDir(prefix = "wyze cfg "): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

type Run = { code: number | null; stdout: string; stderr: string };

/** Run the built CLI. stdin is closed unless `input` is given, so nothing can hang on it. */
function run(
  args: string[],
  opts: { env?: Record<string, string>; input?: string; nodeArgs?: string[] } = {}
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...(opts.nodeArgs ?? []), distIndex, ...args], {
      env: { ...process.env, ...opts.env },
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout!.on("data", (chunk) => (stdout += chunk));
    child.stderr!.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    if (opts.input !== undefined) child.stdin!.end(opts.input);
  });
}

describe("built binary smoke test", () => {
  it("--help exits 0 and prints usage", async () => {
    const { code, stdout } = await run(["--help"]);
    expect(code).toBe(0);
    expect(stdout).toContain("wyze");
    expect(stdout).toContain("--help");
    expect(stdout).toContain("--version");
    expect(stdout).toContain("login");
    expect(stdout).toContain("logout");
  });

  it("--version matches package.json", async () => {
    const { stdout } = await run(["--version"]);
    const pkg = JSON.parse(readFileSync(path.resolve(path.dirname(distIndex), "../package.json"), "utf-8"));
    expect(stdout.trim()).toBe(pkg.version);
  });

  // A piped run is machine-readable whether or not --json was passed.
  it("doctor reports a missing account and exits 1", async () => {
    const { code, stdout } = await run(["doctor"]);
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout);
    expect(parsed).toMatchObject({ cli: "wyze", ok: false, devices: [], findings: [{
      id: "wyze.sign-in", target: "install", fix: { by: "person", action: "wyze.sign-in" },
      repair: { attempted: false, result: "skipped", detail: "" },
    }] });
    const names = parsed.checks.map((c: { name: string }) => c.name);
    expect(names).toContain("Node.js");
    expect(names).toContain("Platform");
    expect(names).toContain("wyze on PATH");
  });

  it("doctor --install keeps its verdict out of stdout", async () => {
    const { stdout, stderr } = await run(["doctor", "--install"]);
    expect(() => JSON.parse(stdout)).not.toThrow();
    expect(stderr).toMatch(/Installed\.|Almost there/);
  });

  it("auth shows status when not signed in", async () => {
    const { code, stdout } = await run(["auth"]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ authenticated: false });
  });

  it("login takes no site or key argument", async () => {
    const { stdout } = await run(["login", "--help"]);
    expect(stdout).toContain("--paste");
    expect(stdout).toContain("--force");
    expect(stdout).not.toContain("--api-key");
  });

  it("reports a failure with exit code 1 and the whole message on stderr", async () => {
    const { code, stdout, stderr } = await run(["whoami"]);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({ error: true, message: "Not signed in." });
  });
});

describe("settings file", () => {
  it("config path honors the override", async () => {
    const file = path.join(tempDir(), "config.json");
    const { stdout } = await run(["config", "path"], {
      env: { WYZE_CLI_CONFIG_FILE: file },
    });
    expect(JSON.parse(stdout)).toEqual({ path: file });
  });

  it("config show reports a broken settings file and doctor survives it", async () => {
    const file = path.join(tempDir(), "config.json");
    writeFileSync(file, JSON.stringify({ readonly: true }));
    const env = { WYZE_CLI_CONFIG_FILE: file };

    const failed = await run(["config", "show"], { env });
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("Invalid settings");

    const doctor = await run(["doctor"], { env });
    expect(doctor.code).toBe(1);
    const check = JSON.parse(doctor.stdout).checks.find((c: { name: string }) => c.name === "Config file");
    expect(check.ok).toBe(false);
    expect(check.fix.join(" ")).toContain("Invalid settings");
  });

  it("reads a settings file at a path with spaces and non-English characters", async () => {
    const dir = path.join(tempDir("wyze tést 日本語 "), "Configuración de prueba");
    mkdirSync(dir);
    const file = path.join(dir, "ajustes 設定.json");
    writeFileSync(file, JSON.stringify({ account: "cuenta-ñ", timeoutMs: 1234 }), "utf-8");

    const { code, stdout } = await run(["config", "show"], {
      env: { WYZE_CLI_CONFIG_FILE: file },
    });
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      path: file,
      settings: { account: "cuenta-ñ", timeoutMs: 1234 },
    });
  });
});

describe("closed pipes", () => {
  // console.log swallows a write error by itself, so an ordinary command proves
  // nothing about the listener in src/index.ts. This file loads before the CLI and
  // acts once the command is done, so it reaches the listener the way a direct
  // stream write would (commander, a large result, a progress line).
  function preload(body: string): string {
    const file = path.join(tempDir(), "after-command.mjs");
    writeFileSync(file, `let done = false;
process.on("beforeExit", () => {
  if (done) return;
  done = true;
  ${body}
});
`);
    return pathToFileURL(file).href;
  }

  /** Start the CLI with a reader that closes stdout before the CLI writes anything. */
  function runWithClosedStdout(args: string[], nodeArgs: string[] = []): Promise<Run> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [...nodeArgs, distIndex, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.destroy();
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: "", stderr }));
    });
  }

  it.each([[["doctor"]], [["--help"]], [["config", "path"]]])(
    "%j exits 0 with no stack trace when the reader closes early",
    async (args) => {
      const { code, stderr } = await runWithClosedStdout(args);
      expect(stderr).toBe("");
      expect(code).toBe(0);
    }
  );

  it("exits 0 when a direct stream write hits the closed pipe", async () => {
    const hook = preload(`process.stdout.write("more output\\n");`);
    const { code, stderr } = await runWithClosedStdout(["doctor"], ["--import", hook]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
  });

  it.each(["stdout", "stderr"])("exits 0 on an EPIPE from %s", async (stream) => {
    const hook = preload(
      `process.${stream}.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));`
    );
    const { code } = await run(["config", "path"], { nodeArgs: ["--import", hook] });
    expect(code).toBe(0);
  });

  it("does not hide any other stream error", async () => {
    const hook = preload(
      `process.stdout.emit("error", Object.assign(new Error("disk trouble"), { code: "EIO" }));`
    );
    const { code, stderr } = await run(["config", "path"], { nodeArgs: ["--import", hook] });
    expect(code).not.toBe(0);
    expect(stderr).toContain("disk trouble");
  });
});

describe("Ctrl-C at a prompt", () => {
  // Standard input is a pipe here, so this file makes it act as a terminal. The CLI
  // then reads the Ctrl-C byte the way it reads a real key press.
  function fakeTerminal(): string {
    const file = path.join(tempDir(), "fake-terminal.mjs");
    writeFileSync(file, `process.stdin.isTTY = true;
process.stdin.setRawMode = (mode) => {
  process.stderr.write("raw mode: " + mode + "\\n");
  return process.stdin;
};
`);
    return pathToFileURL(file).href;
  }

  it("exits 130 and restores typing", async () => {
    const { code, stdout, stderr } = await run(["login", "--paste"], {
      input: "\x03",
      nodeArgs: ["--import", fakeTerminal()],
    });
    expect(code).toBe(130);
    expect(stdout).toBe("");
    expect(stderr).toContain("Cancelled.");
    expect(stderr).not.toContain("Error:");
    expect(stderr).toContain("raw mode: true");
    expect(stderr.lastIndexOf("raw mode: false")).toBeGreaterThan(stderr.lastIndexOf("raw mode: true"));
  });
});

describe("bare command", () => {
  it("fails cleanly when sign-in gets no key", async () => {
    const { code, stdout, stderr } = await run([]);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({ error: true, message: expect.stringContaining("Supply the four Wyze sign-in values") });
  });

  it("shows help when developer credentials come from the environment", async () => {
    const { code, stdout } = await run([], { env: {
      WYZE_EMAIL: "demo@example.com", WYZE_PASSWORD: "fake-password", WYZE_KEY_ID: "key-id", WYZE_API_KEY: "env-key",
    } });
    expect(code).toBe(0);
    expect(stdout).toContain("Usage: wyze");
  });
});

describe("Wyze account and devices", () => {
  it("signs in, verifies, refreshes, reports, and guards power commands", async () => {
    const { createServer } = await import("node:http");
    const dir = tempDir();
    const credentials = { email: "demo@example.com", password: "fake-password", keyId: "test-id", apiKey: "test-key" };
    const tokens = (name: string) => ({ access_token: name, refresh_token: `refresh-${name}`, user_id: "test-user" });
    const calls: Array<{ url: string; body: Record<string, unknown>; keyId?: string | string[]; key?: string | string[] }> = [];
    const camera = { mac: "opaque-camera", product_model: "TEST-CAM", product_type: "Camera", conn_state: 0, nickname: "Porch" };
    const garage = { ...camera, mac: "AABBCC000002", nickname: "Garage" };
    const pump = { mac: "AABBCC000001", product_model: "WLPP1CFH", product_type: "Plug", conn_state: 1, nickname: "Pump", device_params: { power_switch: 1 } };
    const outdoor = { mac: "AABBCC000003", product_model: "WLPPO", product_type: "Plug", conn_state: 1, nickname: "Outdoor" };
    const outdoorOutlet = { ...outdoor, mac: "AABBCC000003-1", parent_device_mac: outdoor.mac, product_model: "WLPPO-SUB", nickname: "Outdoor right" };
    let includeOutdoor = false;
    const schedule = {
      auto_id: "test-rule", is_enable: 1, trigger_setting: { trigger_condition_type: 2 },
      trigger_list: [{ trigger_key: "timer", trigger_index: 0, trigger_params: { key: "timer", data: "30 7 * * 1" } }],
      action_list: [{ action_key: "send_local_auto", action_index: 0, action_params: { key: "turn_on" } }],
    };
    let expired = false;
    let malformed = false;
    let refreshed = false;
    let refreshExpired = false;
    let refuse = false;
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
      const url = req.url!;
      calls.push({ url, body, keyId: req.headers.keyid, key: req.headers.apikey });
      let data: unknown = { code: 1, data: {} };
      if (url === "/api/user/login") {
        data = refuse ? { message: credentials.password } : tokens(refreshExpired ? "signed-in-again" : "initial");
      }
      if (url.endsWith("get_object_list")) {
        data = expired && body.access_token === "initial" || refreshExpired && body.access_token === "rotated"
          ? { code: 2001, msg: "AccessTokenError" }
          : { code: "1", data: { device_list: malformed ? {} : [camera, pump, garage, ...(includeOutdoor ? [outdoor, outdoorOutlet] : [])] } };
      }
      if (url.endsWith("refresh_token")) {
        refreshed = true;
        data = refreshExpired ? { code: 2002, msg: "RefreshTokenError" } : { code: "1", data: tokens("rotated") };
      }
      if (url.endsWith("/timer/get")) data = { code: 1, data: { action_value: "1", delay_time: 60, plan_execute_ts: 1700000060000 } };
      if (url.endsWith("/get_property_list")) data = { code: 1, data: { property_list: [
        { pid: "P1614", pvalue: "1" }, { pid: "P1612", pvalue: "-56" }, { pid: "P13", pvalue: "0", ts: "1700000000000" },
        { pid: "wifi_password", pvalue: "private-ignored-value" },
      ] } };
      if (url.endsWith("/get_device_Info")) data = { code: 1, data: {
        firmware_ver: "1.2.3", hardware_ver: "1", ssid: "Test IoT", ip: "192.0.2.15", wifi_password: "private-ignored-value",
      } };
      if (url.endsWith("/get_auto_list")) data = { code: 1, data: { auto_list: [schedule] } };
      if (url.endsWith("/usage_record_list")) data = { code: 1, data: { usage_record_list: [
        { date_ts: "1700006400000", data: body.device_mac === outdoor.mac ? "[110, 20, 0]" : [10, "15", 0] },
      ] } };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(data));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Fake server has no port.");
      const base = `http://127.0.0.1:${address.port}`;
      const hook = path.join(dir, "fake-fetch.mjs");
      writeFileSync(hook, `
        const real = globalThis.fetch;
        globalThis.fetch = (input, opts) => {
          const url = new URL(input);
          if (url.origin === "https://auth-prod.api.wyze.com") return real(${JSON.stringify(base)} + url.pathname, opts);
          if (url.origin !== ${JSON.stringify(base)}) throw new Error("Blocked a request to a real service.");
          return real(input, opts);
        };
      `);
      const env = {
        WYZE_CLI_CREDENTIAL_STORE: "file",
        WYZE_CLI_CREDENTIALS_FILE: path.join(dir, "credentials.json"),
        WYZE_CLI_CONFIG_FILE: path.join(dir, "config.json"),
        WYZE_BASE_URL: base,
      };
      const options = { env, nodeArgs: ["--import", pathToFileURL(hook).href] };
      const cli = (...args: string[]) => run([...args, "--json"], options);
      writeFileSync(env.WYZE_CLI_CREDENTIALS_FILE, JSON.stringify({
        "apiKey:default": JSON.stringify({ keyId: credentials.keyId, apiKey: credentials.apiKey }),
      }), { mode: 0o600 });
      refuse = true;
      const rejected = await run(["login", "--paste", "--json"], { ...options, input: JSON.stringify(credentials) });
      expect(rejected.code).toBe(1);
      expect(rejected.stderr).not.toContain(credentials.password);
      expect(JSON.parse((await cli("auth")).stdout)).toMatchObject({ authenticated: false });
      refuse = false;

      const signInWithSavedKey = JSON.stringify({ email: credentials.email, password: credentials.password });
      const forced = await run(["login", "--paste", "--force", "--json"], { ...options, input: signInWithSavedKey });
      expect(forced.code).toBe(1);
      expect(calls).toHaveLength(1);

      const signedIn = await run(["login", "--paste", "--json"], { ...options, input: signInWithSavedKey });
      expect(JSON.parse(signedIn.stdout)).toMatchObject({ loggedIn: true, persistent: true });
      expect((await run([], options)).stdout).toContain("Usage: wyze");
      const firstGoodLogin = calls[1]!;
      expect(firstGoodLogin).toMatchObject({ url: "/api/user/login", keyId: credentials.keyId, key: credentials.apiKey });
      expect(firstGoodLogin.body.password).toMatch(/^[a-f0-9]{32}$/);
      const saved = readFileSync(env.WYZE_CLI_CREDENTIALS_FILE, "utf8");
      expect(saved).not.toContain(credentials.password);
      expect(JSON.parse(saved)).not.toHaveProperty("apiKey:default");
      expect(JSON.parse(JSON.parse(saved)["session:default"])).toMatchObject({
        credentials: { keyId: credentials.keyId, apiKey: credentials.apiKey },
        tokens: tokens("initial"),
      });

      expired = true;
      const checked = await cli("doctor", "--repair", "--wait", "30", "--dry-run");
      expect(checked.code).toBe(1);
      expect(refreshed, checked.stdout + checked.stderr).toBe(true);
      expect(JSON.parse(checked.stdout)).toMatchObject({
        cli: "wyze",
        devices: [
          { id: "opaque-camera", mac: null, address: null, network: null, lastSeen: null, cloud: "offline" },
          { id: "aa:bb:cc:00:00:01", mac: "aa:bb:cc:00:00:01", address: null, network: null, lastSeen: null, cloud: "online", power: "on" },
          { id: "aa:bb:cc:00:00:02", mac: "aa:bb:cc:00:00:02", cloud: "offline" },
        ],
        findings: [{
          id: "wyze.device-offline", target: "aa:bb:cc:00:00:02", status: "fail",
          fix: { action: "wyze.device-offline", by: "person" },
          repair: { attempted: false, result: "skipped", detail: "" },
        }],
      });
      expect(JSON.parse((await cli("status", "aa-bb-cc-00-00-01")).stdout)).toMatchObject({
        name: "Pump", address: null, network: null, lastSeen: null,
      });
      const missing = await cli("doctor", "--device", "Unknown");
      expect(JSON.parse(missing.stdout).findings).toMatchObject([{
        id: "wyze.device-not-found", target: "install",
        fix: { action: "wyze.device-not-found", by: "none" },
        repair: { attempted: false, result: "skipped", detail: "" },
      }]);
      expect(calls.filter((call) => call.url.endsWith("refresh_token"))).toHaveLength(1);
      expect(calls.at(-1)?.body.access_token).toBe("rotated");

      expect(JSON.parse((await cli("off", "Pump", "--dry-run")).stdout)).toMatchObject({ dryRun: true, changed: false });
      expect((await cli("off", "Pump", "--read-only", "--yes")).code).toBe(1);
      expect((await cli("off", "Pump")).code).toBe(1);
      expect((await cli("off", "Porch", "--yes")).code).toBe(1);
      expect(calls.filter((call) => call.url.endsWith("set_property"))).toHaveLength(0);
      expect(JSON.parse((await cli("off", "Pump", "--yes")).stdout)).toMatchObject({ changed: true, requestedPower: "off" });
      expect(calls.at(-1)).toMatchObject({ body: { device_mac: pump.mac, pid: "P3", pvalue: "0" } });

      expect(JSON.parse((await cli("timer", "show", "Pump")).stdout).timer).toMatchObject({ action_value: 1, delay_time: 60 });
      expect(JSON.parse((await cli("away", "Pump")).stdout)).toMatchObject({ enabled: true });
      expect(JSON.parse((await cli("schedules", "list", "Pump")).stdout).schedules).toEqual([schedule]);
      const scheduleFile = path.join(dir, "schedule.json");
      writeFileSync(scheduleFile, JSON.stringify(schedule));
      for (const [args, pathSuffix, wire] of [
        [["timer", "set", "Pump", "off", "60"], "/timer/set", { device_mac: pump.mac, action_value: 0, delay_time: 60 }],
        [["timer", "cancel", "Pump"], "/timer/cancel", { device_mac: pump.mac, action_type: 1 }],
        [["away", "Pump", "on"], "/run_action", { instance_id: pump.mac, action_key: "switch_rule" }],
        [["away", "Pump", "off"], "/set_property", { device_mac: pump.mac, pid: "P1614", pvalue: "0" }],
        [["schedules", "add", "Pump", "--data-file", scheduleFile], "/add_auto_list", { auto_list: [expect.objectContaining({ auto_type: 1 })] }],
        [["schedules", "set", "Pump", "test-rule", "--data-file", scheduleFile], "/set_auto_list", { auto_list: [expect.objectContaining({ auto_id: "test-rule" })] }],
        [["schedules", "delete", "Pump", "test-rule"], "/delete_auto_list", { auto_ids: ["test-rule"], instance_Id: pump.mac }],
      ] as const) {
        const prior = calls.filter((call) => call.url.endsWith(pathSuffix)).length;
        expect((await cli(...args, "--read-only", "--yes")).code).toBe(1);
        expect((await cli(...args)).code).toBe(1);
        expect(JSON.parse((await cli(...args, "--dry-run")).stdout)).toMatchObject({ dryRun: true, changed: false });
        expect(calls.filter((call) => call.url.endsWith(pathSuffix))).toHaveLength(prior);
        const result = await cli(...args, "--yes");
        expect(result.code, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({ changed: true });
        expect(calls.at(-1)).toMatchObject({ url: expect.stringContaining(pathSuffix), body: wire });
      }

      const detailResult = await cli("details", "Pump");
      expect(detailResult.code, detailResult.stderr).toBe(0);
      expect(JSON.parse(detailResult.stdout)).toMatchObject({ firmware: "1.2.3", hardware: "1", signalDbm: -56, network: "Test IoT", address: "192.0.2.15" });
      expect(detailResult.stdout).not.toContain("private-ignored-value");
      expect(JSON.parse((await cli("properties", "get", "Pump", "P13")).stdout).properties).toEqual([{ pid: "P13", pvalue: "0", ts: 1700000000000 }]);
      const beforeSecret = calls.length;
      expect((await cli("properties", "get", "Pump", "wifi_password")).code).toBe(1);
      expect(calls).toHaveLength(beforeSecret);

      const propertyFile = path.join(dir, "properties.json");
      writeFileSync(propertyFile, JSON.stringify([{ pid: "P13", pvalue: 1 }, { pid: "P1614", pvalue: "0" }]));
      for (const [args, pathSuffix, wire] of [
        [["properties", "set", "Pump", "P13", "1"], "/set_property", { device_mac: pump.mac, device_model: pump.product_model, pid: "P13", pvalue: "1" }],
        [["properties", "set-many", "Pump", "--data-file", propertyFile], "/set_property_list", { device_mac: pump.mac, property_list: [{ pid: "P13", pvalue: "1" }, { pid: "P1614", pvalue: "0" }] }],
      ] as const) {
        const prior = calls.filter((call) => call.url.endsWith(pathSuffix)).length;
        expect((await cli(...args, "--read-only", "--yes")).code).toBe(1);
        expect((await cli(...args)).code).toBe(1);
        expect(JSON.parse((await cli(...args, "--dry-run")).stdout)).toMatchObject({ dryRun: true, changed: false });
        expect(calls.filter((call) => call.url.endsWith(pathSuffix))).toHaveLength(prior);
        const result = await cli(...args, "--yes");
        expect(result.code, result.stderr).toBe(0);
        expect(calls.at(-1)).toMatchObject({ url: expect.stringContaining(pathSuffix), body: wire });
      }

      includeOutdoor = true;
      const usage = await cli("usage", "Pump", "--from", "2023-11-15", "--to", "2023-11-16");
      expect(usage.code, usage.stderr).toBe(0);
      expect(JSON.parse(usage.stdout)).toMatchObject({ unit: "minutes", scope: "device", total: 25 });
      expect(calls.at(-1)).toMatchObject({ body: { device_mac: pump.mac, date_begin: 1700006400000, date_end: 1700092800000 } });
      const energy = await cli("energy", "Outdoor right", "--from", "2023-11-15", "--to", "2023-11-16");
      expect(energy.code, energy.stderr).toBe(0);
      expect(JSON.parse(energy.stdout)).toMatchObject({ unit: "Wh", scope: "both-outlets", total: 130, totalKwh: 0.13 });
      expect(calls.at(-1)).toMatchObject({ body: { device_mac: outdoor.mac } });
      const priorUsage = calls.filter((call) => call.url.endsWith("/usage_record_list")).length;
      expect((await cli("energy", "Pump")).code).toBe(1);
      expect((await cli("usage", "Pump", "--from", "2023-02-29")).code).toBe(1);
      expect(calls.filter((call) => call.url.endsWith("/usage_record_list"))).toHaveLength(priorUsage);

      refreshExpired = true;
      expect((await cli("devices")).code).toBe(0);
      expect(calls.slice(-4).map((call) => call.url)).toEqual([
        "/app/v2/home_page/get_object_list", "/app/user/refresh_token", "/api/user/login", "/app/v2/home_page/get_object_list",
      ]);
      expect(calls.at(-1)?.body.access_token).toBe("signed-in-again");

      malformed = true;
      const broken = await cli("devices");
      expect(broken.code).toBe(1);
      expect(JSON.parse(broken.stderr)).toMatchObject({ message: expect.stringContaining("unexpected device list reply") });
      const cloudError = await cli("doctor");
      expect(JSON.parse(cloudError.stdout).findings).toMatchObject([{
        id: "wyze.cloud", target: "install", fix: { action: "wyze.cloud", by: "none" },
        repair: { attempted: false, result: "skipped", detail: "" },
      }]);
      expect((await cli("logout")).code).toBe(0);
      expect(JSON.parse((await cli("auth")).stdout)).toMatchObject({ authenticated: false });

      malformed = false;
      const envOptions = {
        ...options,
        env: {
          ...env,
          WYZE_EMAIL: credentials.email,
          WYZE_PASSWORD: credentials.password,
          WYZE_KEY_ID: credentials.keyId,
          WYZE_API_KEY: credentials.apiKey,
        },
      };
      expect((await run(["devices"], envOptions)).code).toBe(0);
      expect(JSON.parse((await cli("auth")).stdout)).toMatchObject({ authenticated: true });
      expect((await run(["login"], envOptions)).code).toBe(0);
      expect(JSON.parse((await cli("auth")).stdout)).toMatchObject({ authenticated: true });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  // About 90 commands in a row: 13 to 18 seconds on a Windows CI machine, so leave room.
  }, 60_000);
});

describe("Wyze session reuse across CLI processes", () => {
  const signInPath = "/api/user/login";
  const refreshPath = "/app/user/refresh_token";
  const devicesPath = "/app/v2/home_page/get_object_list";
  const credentials = { email: "demo@example.com", password: "fake-password", keyId: "test-id", apiKey: "test-key" };

  function token(id: string, seconds: number) {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds })).toString("base64url");
    return `${id}.${payload}.fake-signature`;
  }

  async function withSessionServer(test: (fixture: {
    cli: (...args: string[]) => Promise<Run>;
    calls: string[];
    file: string;
    state: { rejectAccess: boolean; refreshStatus: number; signInStatus: number };
  }) => Promise<void>) {
    const { createServer } = await import("node:http");
    const dir = tempDir();
    const file = path.join(dir, "credentials.json");
    const calls: string[] = [];
    const state = { rejectAccess: false, refreshStatus: 200, signInStatus: 200 };
    let generation = 0;
    const server = createServer(async (req, res) => {
      const url = req.url!;
      calls.push(url);
      req.resume();
      res.setHeader("content-type", "application/json");
      if (url === signInPath || url === refreshPath) {
        // Allow commands launched together to overlap during sign-in or refresh.
        await new Promise((resolve) => setTimeout(resolve, 200));
        res.statusCode = url === signInPath ? state.signInStatus : state.refreshStatus;
        if (res.statusCode !== 200) {
          if (res.statusCode === 429) res.setHeader("retry-after", "60");
          res.end(JSON.stringify({}));
          return;
        }
        generation++;
        const access = token(`access-${generation}`, 3600);
        const refresh = token(`refresh-${generation}`, 7200);
        const tokens = { access_token: access, refresh_token: refresh };
        res.end(JSON.stringify(url === signInPath ? tokens : { code: 1, data: tokens }));
        return;
      }
      if (url === devicesPath) {
        res.statusCode = state.rejectAccess ? 401 : 200;
        res.end(JSON.stringify({ code: 1, data: { device_list: [] } }));
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const hook = path.join(dir, "local-fetch.mjs");
      writeFileSync(hook, `
        const real = globalThis.fetch;
        globalThis.fetch = (input, opts) => {
          const url = new URL(input);
          if (url.origin === "https://auth-prod.api.wyze.com") return real(${JSON.stringify(base)} + url.pathname, opts);
          if (url.origin !== ${JSON.stringify(base)}) throw new Error("Blocked a request to a real service.");
          return real(input, opts);
        };
      `);
      const env = {
        WYZE_CLI_CREDENTIAL_STORE: "file", WYZE_CLI_CREDENTIALS_FILE: file,
        WYZE_CLI_CONFIG_FILE: path.join(dir, "config.json"), WYZE_BASE_URL: base,
        WYZE_EMAIL: credentials.email, WYZE_PASSWORD: credentials.password, WYZE_KEY_ID: credentials.keyId, WYZE_API_KEY: credentials.apiKey,
      };
      const cli = (...args: string[]) => run([...args, "--json", "--verbose"], { env, nodeArgs: ["--import", pathToFileURL(hook).href] });
      await test({ cli, calls, file, state });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  function expectRead(result: Run, command: string): void {
    if (command === "doctor") {
      expect(JSON.parse(result.stdout)).toMatchObject({
        checks: expect.arrayContaining([{ name: "Wyze cloud", ok: true, value: "0 devices in the account" }]),
        findings: [],
      });
    } else {
      expect(result.code).toBe(0);
    }
  }

  it("signs in exactly once for three reads in a row and two in parallel", async () => {
    await withSessionServer(async ({ cli, calls, file }) => {
      for (const command of ["devices", "doctor", "devices"]) {
        expectRead(await cli(command), command);
      }
      const parallel = await Promise.all([cli("devices"), cli("doctor")]);
      expectRead(parallel[0], "devices");
      expectRead(parallel[1], "doctor");
      for (const result of parallel) {
        expect(result.stderr).toContain("using the saved session");
      }
      expect(calls).toEqual([signInPath, ...Array(5).fill(devicesPath)]);
      const stored = JSON.parse(JSON.parse(readFileSync(file, "utf8"))["session:default"]);
      expect(stored).toMatchObject({
        tokens: { access_token: expect.any(String), refresh_token: expect.any(String) },
        accessExpiresAt: expect.any(Number), refreshExpiresAt: expect.any(Number),
      });
      expect(stored.accessExpiresAt).toBeGreaterThan(Date.now());
      expect(stored.refreshExpiresAt - stored.accessExpiresAt).toBe(3600_000);
    });
  });

  it("shares a cold sign-in, refreshes on expiry, and retries a 401 only once", async () => {
    await withSessionServer(async ({ cli, calls, file, state }) => {
      const lock = `${file}.lock`;
      const abandonedAt = new Date(Date.now() - 5000);
      writeFileSync(lock, "", { mode: 0o600 });
      utimesSync(lock, abandonedAt, abandonedAt);
      const initial = await Promise.all([cli("login"), cli("login")]);
      expect(initial.map(({ code }) => code)).toEqual([0, 0]);
      expect(calls.filter((path) => path === signInPath)).toHaveLength(1);

      const saved = JSON.parse(readFileSync(file, "utf8"));
      const old = JSON.parse(saved["session:default"]);
      saved["session:default"] = JSON.stringify({ ...old, accessExpiresAt: Date.now() - 1000 });
      writeFileSync(file, JSON.stringify(saved));
      calls.length = 0;
      const refreshed = await Promise.all([cli("devices"), cli("doctor")]);
      expectRead(refreshed[0], "devices");
      expectRead(refreshed[1], "doctor");
      expect(calls).toEqual([refreshPath, devicesPath, devicesPath]);

      calls.length = 0;
      state.rejectAccess = true;
      expect((await cli("devices")).code).toBe(1);
      expect(calls).toEqual([devicesPath, refreshPath, devicesPath]);

      calls.length = 0;
      state.refreshStatus = 503;
      const before = readFileSync(file, "utf8");
      expect((await cli("devices")).code).toBe(1);
      expect(calls).toEqual([devicesPath, refreshPath]);
      expect(readFileSync(file, "utf8")).toBe(before);

      calls.length = 0;
      state.refreshStatus = 401;
      expect((await cli("devices")).code).toBe(1);
      expect(calls).toEqual([devicesPath, refreshPath, signInPath, devicesPath]);
    });
  });

  it("shares the Retry-After pause when sign-in is rate limited", async () => {
    await withSessionServer(async ({ cli, calls, state }) => {
      state.signInStatus = 429;
      const parallel = await Promise.all([cli("devices"), cli("devices")]);
      for (const result of parallel) {
        expect(result.code).toBe(1);
        expect(result.stderr).toMatch(/Wait \d+ seconds before trying again/);
      }
      expect(calls).toEqual([signInPath]);
    });
  });
});
