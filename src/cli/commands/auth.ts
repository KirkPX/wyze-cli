import { getCredentialStoreInfo } from "../../auth.js";
import { resolveConfig } from "../../config.js";
import { loadSession, readEnvironmentCredentials } from "../../session-store.js";
import { reporter } from "../output.js";
import { loginCommand, logoutCommand } from "./login.js";

export async function authCommand(opts: {
  status?: boolean; login?: boolean; logout?: boolean; account?: string; json?: boolean; readOnly?: boolean;
}): Promise<void> {
  if (!opts.status) {
    if (opts.logout) return logoutCommand(opts);
    if (opts.login) return loginCommand(opts);
  }
  const cfg = resolveConfig(opts);
  const store = getCredentialStoreInfo();
  const session = loadSession(cfg.account);
  const authenticated = session ? session.origin === new URL(cfg.baseUrl).origin : Boolean(readEnvironmentCredentials());
  reporter(opts).result(
    { account: cfg.account, authenticated, credentialStore: store.kind, persistent: store.persistent },
    `${cfg.account} · ${authenticated ? "Credentials available" : "Run wyze login"}`
  );
}
