import { describe, expect, it, vi } from "vitest";
import { buildClassicSetupPacket, pairClassic, requireClassicWifiAccess, selectClassicNetwork } from "../src/classic-setup.js";

const ssid = "Home IoT";
const target = { ssid: "wyze_smartplug_ap_TEST", bssid: "aa:bb:cc:dd:ee:01" };
const scan = { interface: "en0", ssid, networks: [target] };

function fixture() {
  let joined = scan;
  const transport = {
    send: vi.fn(async () => {}),
    ipv4: vi.fn(() => undefined),
    pause: vi.fn(async () => {}),
    wifi: vi.fn(async (request: { action: string; ssid?: string; bssid?: string }) => {
      if (request.action === "join") joined = { ...scan, ssid: request.ssid! };
      return { ...joined, bssid: joined.ssid === target.ssid ? target.bssid : undefined };
    }),
  };
  const cloud = {
    startPlugSetup: vi.fn(async () => "fixture-token"),
    checkPlugSetup: vi.fn(async () => ({ binding_result: 1, device_mac: "AABBCCDDEE01" })),
  };
  return { cloud, transport };
}

describe("classic Wyze plug setup", () => {
  it("requests a code, sends a setup packet, reconnects Wi-Fi, and confirms the MAC", async () => {
    const { cloud, transport } = fixture();
    const mac = await pairClassic(cloud, scan, target, ssid, "fake-password", 5, transport);
    expect(mac).toBe(target.bssid);
    expect(transport.wifi).toHaveBeenNthCalledWith(1, { action: "join", ...target });
    expect(transport.wifi).toHaveBeenLastCalledWith({ action: "join", ssid, password: "fake-password" });
    expect(cloud.checkPlugSetup).toHaveBeenCalledWith("fixture-token");
    expect(transport.send.mock.invocationCallOrder[0]!).toBeLessThan(cloud.checkPlugSetup.mock.invocationCallOrder[0]!);
  });

  it("restores the original network when sending fails", async () => {
    const { cloud, transport } = fixture();
    transport.send.mockRejectedValueOnce(new Error("Send failed"));
    await expect(pairClassic(cloud, scan, target, ssid, "fake-password", 5, transport)).rejects.toThrow("Send failed");
    expect(transport.wifi).toHaveBeenLastCalledWith({ action: "join", ssid, password: "fake-password" });
    expect(cloud.checkPlugSetup).not.toHaveBeenCalled();
  });

  it("avoids switching networks when Wyze refuses to issue a code", async () => {
    const { cloud, transport } = fixture();
    cloud.startPlugSetup.mockRejectedValueOnce(new Error("Sign in first"));
    await expect(pairClassic(cloud, scan, target, ssid, "fake-password", 5, transport)).rejects.toThrow("Sign in first");
    expect(transport.wifi).not.toHaveBeenCalled();
  });

  it("requires a unique setup network and lets the user select by exact name", () => {
    const other = { ssid: "wyze_smartplug_ap_OTHER", bssid: "aa:bb:cc:dd:ee:02" };
    expect(() => selectClassicNetwork({ ...scan, networks: [] })).toThrow("No WLPP1");
    expect(() => selectClassicNetwork({ ...scan, networks: [target, other] })).toThrow("More than one");
    expect(selectClassicNetwork({ ...scan, networks: [target, other] }, other.ssid)).toEqual(other);
  });

  it("selects an unseparated factory suffix even when macOS hides the BSSID", () => {
    const discovered = { ssid: "wyze_smartplug_apf01a", bssid: null };
    const unrelated = { ssid: "wyze_smartplug_app", bssid: null };
    expect(selectClassicNetwork({ ...scan, networks: [discovered, unrelated] })).toEqual(discovered);
  });

  it("requires both the current Wi-Fi name and the plug's BSSID before pairing", () => {
    expect(() => requireClassicWifiAccess(scan, { ...target, bssid: null })).toThrow("macOS hid the Wi-Fi details");
    expect(() => requireClassicWifiAccess({ ...scan, ssid: undefined }, target)).toThrow("macOS hid the Wi-Fi details");
    expect(requireClassicWifiAccess(scan, target)).toEqual(target);
  });

  it("frames Wi-Fi credentials and the binding code using the classic plug packet format", () => {
    const packet = buildClassicSetupPacket("token", ssid, "fake-password");
    expect(packet.toString("ascii", 0, 2)).toBe("HL");
    expect(packet.readUInt16LE(2)).toBe(5);
    expect(packet.readUInt16LE(4)).toBe(106);
    expect(packet.readUInt16LE(6)).toBe(packet.length - 16);
    expect(packet[16]).toBe(5);
    expect(packet.subarray(17, 22).toString()).toBe("token");
    expect(packet.readUInt32LE(22)).toBe(Buffer.from(ssid).toString("base64").length);
    expect(packet.includes("fake-password")).toBe(false);
  });
});
