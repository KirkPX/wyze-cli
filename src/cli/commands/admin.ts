import type { WyzeGroup } from "../../wyze.js";
import { UsageError } from "../../errors.js";
import { createClient } from "../client-helpers.js";
import { deviceWrite, type WriteOptions } from "../device-write.js";
import { assertWritable } from "../guardrails.js";
import { reporter } from "../output.js";

function displayName(input: string): string {
  const name = input.trim();
  if (!name || /[\u0000-\u001f\u007f]/.test(name)) throw new UsageError("Enter a non-empty name without control characters.");
  return name;
}

export async function renameCommand(device: string, name: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const next = displayName(name);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  if (target.device.name === next) {
    reporter(opts).result({ ok: true, changed: false, dryRun: Boolean(opts.dryRun) }, "The device already has that name.");
    return;
  }
  await deviceWrite(target.device, `Rename ${target.device.name} to ${next}`, opts, () => client.renameDevice(target, next));
}

export async function removeCommand(device: string, opts: WriteOptions) {
  if (!opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const target = await client.resolveDevice(device);
  await deviceWrite(target.device, `Remove ${target.device.name} from the Wyze account. Pairing may be needed to add it again`, opts,
    () => client.removeDevice(target));
}

export async function groupsCommand(opts: WriteOptions) {
  const groups = await createClient(opts).groups();
  reporter(opts).result({ groups }, groups.map((group) => `${group.group_id}  ${group.group_name}  ${group.device_list.length} devices`).join("\n") || "No Wyze groups.");
}

export async function groupCommand(
  action: "create" | "rename" | "members" | "delete",
  id: string,
  input: string | string[] | undefined,
  opts: WriteOptions & { type?: string }
) {
  if (!opts.dryRun) assertWritable(opts);
  const client = createClient(opts);
  const groups = await client.groups();
  if (action === "create") {
    const name = displayName(id);
    if (!/^[1-9]\d*$/.test(opts.type ?? "") || !Number.isSafeInteger(Number(opts.type))) {
      throw new UsageError("Pass the Wyze group type ID with --type. The groups list shows IDs for existing group types.");
    }
    if (groups.some((group) => group.group_name.toLowerCase() === name.toLowerCase())) throw new UsageError("A group already has that name.");
    const members = await groupMembers(client, input as string[]);
    await deviceWrite({ id: name }, `Create group ${name} with ${members.length} devices`, opts, () => client.createGroup(name, Number(opts.type), members));
    return;
  }
  const group = findGroup(groups, id);
  const target = { id: String(group.group_id) };
  if (action === "delete") {
    await deviceWrite(target, `Delete group ${group.group_name}`, opts, () => client.removeGroup(group));
    return;
  }
  const name = action === "rename" ? displayName(input as string) : group.group_name;
  const members = action === "members" ? await groupMembers(client, input as string[]) : group.device_list;
  const description = action === "rename" ? `Rename group ${group.group_name} to ${name}`
    : `Replace the members of ${group.group_name} with ${members.map((member) => member.device_mac).join(", ")}`;
  await deviceWrite(target, description, opts, async () => {
    const current = findGroup(await client.groups(), String(group.group_id));
    if (JSON.stringify(current) !== JSON.stringify(group)) throw new UsageError("The group changed while you were confirming. Run the command again.");
    await client.changeGroup(group, name, members);
  });
}

export function findGroup(groups: WyzeGroup[], id: string) {
  const matches = groups.filter((group) => String(group.group_id) === id || group.group_name.toLowerCase() === id.toLowerCase());
  if (matches.length !== 1) throw new UsageError(matches.length ? "More than one group matches. Use its numeric ID." : "No Wyze group matches that name or ID.");
  return matches[0]!;
}

async function groupMembers(client: ReturnType<typeof createClient>, ids: string[]) {
  const members = await client.resolveDevices(ids);
  if (new Set(members.map(({ wireId }) => wireId)).size !== members.length) throw new UsageError("Choose each group member once.");
  return members.map((target) => ({ device_mac: target.wireId, product_model: target.device.model }));
}
