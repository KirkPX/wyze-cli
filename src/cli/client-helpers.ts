import { resolveConfig, type ResolvedConfig } from "../config.js";
import { loadAuthRetryAt, loadSession, readEnvironmentCredentials, saveAuthRetryAt, saveSession, withSessionLock } from "../session-store.js";
import { WyzeClient } from "../wyze.js";
import { reporter } from "./output.js";

export type ClientFlags = { json?: boolean; verbose?: boolean; account?: string; baseUrl?: string };

export function createClient(opts: ClientFlags = {}, cfg: ResolvedConfig = resolveConfig(opts)): WyzeClient {
  const r = reporter(opts);
  return new WyzeClient(
    {
      baseUrl: cfg.baseUrl,
      timeoutMs: cfg.timeoutMs,
      onRetry: ({ attempt, maxRetries, delayMs, status, operation }) =>
        r.note(`Wyze answered ${status} for ${operation}. Retrying in ${Math.ceil(delayMs / 1000)}s (${attempt + 1}/${maxRetries}).`),
    },
    {
      get: () => loadSession(cfg.account), save: (session) => saveSession(cfg.account, session), exclusive: withSessionLock,
      retryAt: () => loadAuthRetryAt(cfg.account), deferAuth: (retryAt) => saveAuthRetryAt(cfg.account, retryAt),
    },
    readEnvironmentCredentials,
    opts.verbose ? (event) => r.warn({
      saved: "Wyze is using the saved session.",
      refresh: "Wyze is refreshing the session.",
      "sign-in": "Wyze is requesting a new sign-in.",
    }[event]) : undefined,
  );
}
