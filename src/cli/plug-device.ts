import { UsageError } from "../errors.js";
import type { DeviceTarget } from "../wyze.js";

export function requirePlug(target: DeviceTarget) {
  if (target.device.type.toLowerCase() !== "plug" && !/^wlpp/i.test(target.device.model)) {
    throw new UsageError("Choose a Wyze plug for this command.");
  }
  return target;
}
