import { getCredentialStore, storeLabel } from "../../auth.js";
import { resolveConfig } from "../../config.js";
import { LoginError } from "../../errors.js";
import { promptLine, promptSecret } from "../../login/prompt.js";
import { clearSession, loadDeveloperKey, loadSession, readEnvironmentCredentials, saveSession, withSessionLock } from "../../session-store.js";
import { DEVELOPER_PORTAL, developerCredentials } from "../../wyze.js";
import { createClient, type ClientFlags } from "../client-helpers.js";
import { assertWritable, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";

type LoginOptions = ClientFlags & GuardOptions & { force?: boolean };

export async function loginCommand(opts: LoginOptions = {}): Promise<void> {
  assertWritable(opts);
  const r = reporter(opts);
  const cfg = resolveConfig(opts);
  const access = loadSession(cfg.account);
  const origin = new URL(cfg.baseUrl).origin;
  const alreadySignedIn = () => r.result({ loggedIn: true, account: cfg.account, changed: false }, `Already signed in (${cfg.account}).`);
  if (!opts.force && access?.origin === origin) {
    await createClient(opts, cfg).listDevices();
    alreadySignedIn();
    return;
  }
  const savedKey = opts.force ? undefined : loadDeveloperKey(cfg.account);
  const input = readEnvironmentCredentials() ?? await readCredentials(r.warn, savedKey);
  const creds = developerCredentials.safeParse(input);
  if (!creds.success) throw new LoginError("Enter your Wyze email, password, Key ID, and API key.", DEVELOPER_PORTAL);
  const savedTo = await withSessionLock(async () => {
    const latest = loadSession(cfg.account);
    if (latest?.origin === origin && (!opts.force || latest.tokens.access_token !== access?.tokens.access_token)) return null;
    const session = await createClient(opts, cfg).signIn(creds.data);
    return saveSession(cfg.account, session);
  });
  if (!savedTo) {
    alreadySignedIn();
    return;
  }
  const persistent = getCredentialStore().persistent;
  r.result(
    { loggedIn: true, changed: true, account: cfg.account, credentialStore: savedTo, persistent },
    `Signed in (${cfg.account}). Credentials stored in your ${storeLabel(savedTo)}.`
  );
}

export async function logoutCommand(opts: LoginOptions = {}): Promise<void> {
  assertWritable(opts);
  const { account } = resolveConfig(opts);
  const changed = await withSessionLock(async () => clearSession(account));
  reporter(opts).result({ cleared: true, changed, account }, `Signed out (${account}).`);
}

export function isConfigured(): boolean {
  return Boolean(loadSession(resolveConfig().account) || readEnvironmentCredentials());
}

async function readCredentials(warn: (message: string) => void, savedKey: ReturnType<typeof loadDeveloperKey>): Promise<unknown> {
  if (!process.stdin.isTTY) {
    try {
      const input: unknown = JSON.parse(await promptSecret(""));
      return savedKey && input && typeof input === "object" && !Array.isArray(input) ? { ...savedKey, ...input } : input;
    } catch {
      throw new LoginError(
        "Supply the four Wyze sign-in values as JSON on stdin or as environment variables.",
        "See `wyze login --paste --help`."
      );
    }
  }
  warn(savedKey ? "Using the developer key saved for this Wyze account." : `Use the Key ID and API key from ${DEVELOPER_PORTAL}`);
  return {
    email: await promptLine("Wyze email: "),
    password: await promptSecret("Wyze password: ", false),
    ...(savedKey ?? { keyId: await promptSecret("Wyze Key ID: "), apiKey: await promptSecret("Wyze API key: ") }),
  };
}
