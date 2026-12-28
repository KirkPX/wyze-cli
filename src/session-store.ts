import { mkdirSync, openSync, closeSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout } from "node:timers/promises";
import { credentialsFilePath, getCredentialStore } from "./auth.js";
import { ConfigError } from "./errors.js";
import { developerCredentials, sessionSchema, type Session } from "./wyze.js";

const developerKey = developerCredentials.pick({ keyId: true, apiKey: true });

export function loadDeveloperKey(account: string) {
  const text = getCredentialStore().getApiKey(account);
  if (!text) return undefined;
  try {
    const result = developerKey.safeParse(JSON.parse(text));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function readEnvironmentCredentials() {
  const { WYZE_EMAIL: email, WYZE_PASSWORD: password, WYZE_KEY_ID: keyId, WYZE_API_KEY: apiKey } = process.env;
  if (![email, password, keyId, apiKey].some(Boolean)) return undefined;
  const result = developerCredentials.safeParse({ email, password, keyId, apiKey });
  if (!result.success) {
    throw new ConfigError("Wyze sign-in from the environment needs WYZE_EMAIL, WYZE_PASSWORD, WYZE_KEY_ID, and WYZE_API_KEY.");
  }
  return result.data;
}

export function loadSession(account: string): Session | null {
  const store = getCredentialStore();
  const text = store.getApiKey(account, "session") ?? store.getApiKey(account);
  if (!text) return null;
  try {
    const result = sessionSchema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function saveSession(account: string, session: Session) {
  const store = getCredentialStore();
  const savedTo = store.setApiKey(account, JSON.stringify({ ...session, savedAt: Date.now() }), "session") ?? store.kind;
  if (store.getApiKey(account)) store.deleteApiKey(account);
  return savedTo;
}

export function loadAuthRetryAt(account: string): number {
  const value = Number(getCredentialStore().getApiKey(account, "authRetryAt"));
  return Number.isFinite(value) ? value : 0;
}

export function saveAuthRetryAt(account: string, retryAt: number): void {
  getCredentialStore().setApiKey(account, String(retryAt), "authRetryAt");
}

export function clearSession(account: string): boolean {
  const store = getCredentialStore();
  const hadCredentials = Boolean(store.getApiKey(account, "session") || store.getApiKey(account));
  store.deleteApiKey(account);
  store.deleteApiKey(account, "session");
  return hadCredentials;
}

/** Only one process at a time may rotate tokens or change the credentials file. */
export async function withSessionLock<T>(action: () => Promise<T>): Promise<T> {
  if (!getCredentialStore().persistent) {
    const result = memoryQueue.then(action);
    memoryQueue = result.then(() => {}, () => {});
    return result;
  }
  const lock = `${credentialsFilePath()}.lock`;
  const deadline = Date.now() + 90_000;
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  while (true) {
    let fd: number;
    try {
      fd = openSync(lock, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() >= deadline) {
        throw new ConfigError("Another Wyze command is saving a sign-in. Try again.",
          `If no Wyze command is running, remove ${lock} and ${lock}.recovery if present.`);
      }
      clearAbandonedLock(lock);
      await setTimeout(100);
      continue;
    }
    try {
      writeFileSync(fd, String(process.pid));
      return await action();
    } finally {
      closeSync(fd);
      rmSync(lock, { force: true });
    }
  }
}

let memoryQueue = Promise.resolve();

function clearAbandonedLock(lock: string): void {
  try {
    // A process may have just created the lock and still be writing its PID.
    if (Date.now() - statSync(lock).mtimeMs < 3000) return;
    const recovery = `${lock}.recovery`;
    const fd = openSync(recovery, "wx", 0o600);
    try {
      // Only one process can remove an abandoned lock. Recheck under that guard.
      const before = statSync(lock);
      if (Date.now() - before.mtimeMs < 3000) return;
      const owner = readFileSync(lock, "utf8");
      if (/^[1-9]\d*$/.test(owner)) {
        try {
          process.kill(Number(owner), 0);
          return;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") return;
        }
      }
      const current = statSync(lock);
      if (current.ino === before.ino && current.mtimeMs === before.mtimeMs) rmSync(lock, { force: true });
    } finally {
      closeSync(fd);
      rmSync(recovery, { force: true });
    }
  } catch (error) {
    if (!["ENOENT", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
}
