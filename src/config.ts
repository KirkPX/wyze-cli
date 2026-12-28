import { settingsFilePath } from "./paths.js";
import { loadSettings, updateSettings, type Settings } from "./settings.js";

const DEFAULT_BASE_URL = "https://api.wyzecam.com";
const DEFAULT_ACCOUNT = "default";

export type ResolveOptions = {
  baseUrl?: string;
  account?: string;
};

export type ResolvedConfig = {
  baseUrl: string;
  account: string;
  timeoutMs?: number;
};

/**
 * The single precedence chain: flags > env > settings file / keychain > default.
 *
 * `settings` can be passed in so `doctor` can use this chain after a broken
 * settings file. Every other caller lets a broken file stop the command.
 */
export function resolveConfig(
  opts: ResolveOptions = {},
  settings: Settings = loadSettings()
): ResolvedConfig {
  const account =
    opts.account || env("WYZE_ACCOUNT") || settings.account || DEFAULT_ACCOUNT;
  const baseUrl =
    opts.baseUrl || env("WYZE_BASE_URL") || settings.baseUrl || DEFAULT_BASE_URL;

  return { baseUrl, account, timeoutMs: settings.timeoutMs };
}

export function setBaseUrl(baseUrl: string): void {
  updateSettings({ baseUrl });
}

export function setAccount(account: string): void {
  updateSettings({ account });
}

/** Where the settings file lives. `doctor` and `config path` print it. */
export function getConfigPath(): string {
  return settingsFilePath();
}

function env(name: string): string | undefined {
  const val = process.env[name];
  return val && val.length > 0 ? val : undefined;
}
