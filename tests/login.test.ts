import { afterEach, describe, expect, it, vi } from "vitest";
import { getCredentialStore, resetCredentialStore } from "../src/auth.js";
import { clearSession, loadSession, readEnvironmentCredentials, saveSession } from "../src/session-store.js";
import type { Session } from "../src/wyze.js";

const credentials = {
  email: "test@example.com",
  password: "test-account-password",
  keyId: "test-key-id",
  apiKey: "test-api-key",
};
const session: Session = {
  credentials: {
    email: credentials.email,
    keyId: credentials.keyId,
    apiKey: credentials.apiKey,
    passwordDigest: "a".repeat(32),
  },
  origin: "https://api.example.com",
  phoneId: "test-device",
  tokens: { access_token: "test-access", refresh_token: "test-refresh" },
};

afterEach(() => {
  vi.unstubAllEnvs();
  resetCredentialStore();
});

describe("Wyze sign-in", () => {
  it("requires all four environment values and writes none of them just by reading", () => {
    vi.stubEnv("WYZE_EMAIL", credentials.email);
    vi.stubEnv("WYZE_PASSWORD", credentials.password);
    vi.stubEnv("WYZE_KEY_ID", credentials.keyId);
    expect(() => readEnvironmentCredentials()).toThrow("WYZE_EMAIL, WYZE_PASSWORD, WYZE_KEY_ID, and WYZE_API_KEY");
    vi.stubEnv("WYZE_API_KEY", credentials.apiKey);
    expect(readEnvironmentCredentials()).toEqual(credentials);
    expect(loadSession("default")).toBeNull();
  });

  it("stores the developer credentials and tokens together under the session entry", () => {
    saveSession("third-floor", session);
    expect(getCredentialStore().getApiKey("third-floor")).toBeNull();
    expect(JSON.parse(getCredentialStore().getApiKey("third-floor", "session")!)).toMatchObject({ ...session, savedAt: expect.any(Number) });
    expect(loadSession("third-floor")).toEqual(session);
    expect(loadSession("default")).toBeNull();
  });

  it("can read a legacy session and migrates it when next saved", () => {
    const store = getCredentialStore();
    store.setApiKey("default", JSON.stringify(session));
    expect(loadSession("default")).toEqual(session);
    const refreshed = { ...session, tokens: { ...session.tokens, access_token: "new-test-access" } };
    saveSession("default", refreshed);
    expect(store.getApiKey("default")).toBeNull();
    expect(loadSession("default")).toEqual(refreshed);
  });

  it("removes both formats so signing out cannot restore a stale session", () => {
    const store = getCredentialStore();
    store.setApiKey("default", JSON.stringify(session));
    store.setApiKey("default", JSON.stringify(session), "session");
    expect(clearSession("default")).toBe(true);
    expect(clearSession("default")).toBe(false);
    expect(loadSession("default")).toBeNull();
  });
});
