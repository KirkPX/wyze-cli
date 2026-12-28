#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command } from "commander";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

// Exit cleanly when the reader closes the pipe early (`wyze doctor | head -1`).
// Without this, the next write raises an uncaught EPIPE, and the CLI dies with a
// stack trace and a non-zero exit. Any other stream error still propagates.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
}

const program = new Command();

// Commander's own errors (a missing option, an unknown command) follow the output
// contract too: one JSON object on stderr when the output is JSON. This is set
// before any subcommand is added, because each subcommand copies it when created.
program.configureOutput({
  outputError: (text, write) => {
    const json = process.argv.includes("--json") || !process.stdout.isTTY;
    if (!json) return write(text);
    const message = text.replace(/^error: /, "").trim();
    write(JSON.stringify({ error: true, message, hint: "Run the command with --help to see its options." }) + "\n");
  },
});

// --json is declared once, here on the root. Commander still accepts it after a
// subcommand (`wyze whoami --json`), and each action merges
// `program.opts()` so the value reaches the handler. Declaring it again on a
// subcommand would bind each copy to its own command, and the handler would read
// whichever object is empty.
program
  .name("wyze")
  .description("Control and diagnose Wyze devices from the terminal")
  .version(version)
  .option("--json", "emit machine-readable JSON")
  .option("--read-only", "refuse any command that would change remote data")
  .option("--verbose", "emit diagnostic details");

// Running `wyze` bare should do the obvious thing: sign you in if you
// never have, and otherwise show what you can do.
program.action(async () => {
  const { isConfigured, loginCommand } = await import("./cli/commands/login.js");
  if (isConfigured()) {
    program.help();
    return;
  }
  const { reporter } = await import("./cli/output.js");
  reporter(program.opts()).note("Welcome to wyze. Let's connect your account.\n");
  await loginCommand(program.opts());
});

program
  .command("login")
  .description("Sign in with a Wyze developer key and account password")
  .addHelpText("after", "\nFor stdin, use JSON with email, password, keyId and apiKey.")
  .option("--paste", "Enter four sign-in values in the terminal or read JSON from stdin")
  .option("--force", "Sign in again, even if already signed in")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { loginCommand } = await import("./cli/commands/login.js");
    await loginCommand({ ...program.opts(), ...opts });
  });

program
  .command("logout")
  .description("Sign out and clear the stored credential")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { logoutCommand } = await import("./cli/commands/login.js");
    await logoutCommand({ ...program.opts(), ...opts });
  });

program
  .command("doctor")
  .description("Check the install, Wyze sign-in and devices")
  .option("--device <name-or-id>", "Check one device")
  .option("--repair", "Report the steps needed to fix a problem")
  .option("--wait <seconds>", "Seconds allowed for a manual repair")
  .option("--dry-run", "Preview repair steps")
  .option("--yes", "Accept Home’s repair confirmation")
  .option("--account <name>", "Named account (default: default)")
  .option("--install", "Close with an install verdict (used by `npm run setup`)")
  .action(async (opts) => {
    const { doctorCommand } = await import("./cli/commands/doctor.js");
    await doctorCommand({ ...program.opts(), ...opts });
  });

const configCmd = program
  .command("config")
  .description("Inspect and change the settings file");

configCmd
  .command("path")
  .description("Print where the settings file lives")
  .action(async (opts) => {
    const { configPath } = await import("./cli/commands/config.js");
    await configPath({ ...program.opts(), ...opts });
  });

configCmd
  .command("show")
  .description("Validate the settings file and print it")
  .action(async (opts) => {
    const { configShow } = await import("./cli/commands/config.js");
    await configShow({ ...program.opts(), ...opts });
  });

configCmd
  .command("set <name> <value>")
  .description("Set one setting, for example `config set readOnly true`")
  .action(async (name: string, value: string, opts) => {
    const { configSet } = await import("./cli/commands/config.js");
    await configSet(name, value, { ...program.opts(), ...opts });
  });

configCmd
  .command("unset <name>")
  .description("Remove one setting")
  .action(async (name: string, opts) => {
    const { configUnset } = await import("./cli/commands/config.js");
    await configUnset(name, { ...program.opts(), ...opts });
  });

program
  .command("auth")
  .description("Manage the stored sign-in from a script")
  .option("--status", "Show current auth status (default)")
  .option("--login", "Verify and store the sign-in")
  .option("--logout", "Clear the stored sign-in")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { authCommand } = await import("./cli/commands/auth.js");
    await authCommand({ ...program.opts(), ...opts });
  });

program
  .command("whoami")
  .description("Show the signed-in Wyze account")
  .option("--account <name>", "Named account (default: default)")
  .option("--base-url <url>", "API base URL")
  .action(async (opts) => {
    const { whoamiCommand } = await import("./cli/commands/whoami.js");
    await whoamiCommand({ ...program.opts(), ...opts });
  });

program
  .command("devices")
  .description("List devices and their last reported cloud state")
  .option("--type <type>", "Show one device type")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { devicesCommand } = await import("./cli/commands/devices.js");
    await devicesCommand({ ...program.opts(), ...opts });
  });

program
  .command("status <device>")
  .description("Show one device by name or ID")
  .option("--account <name>", "Named account (default: default)")
  .action(async (device: string, opts) => {
    const { statusCommand } = await import("./cli/commands/devices.js");
    await statusCommand(device, { ...program.opts(), ...opts });
  });

program
  .command("setup")
  .description("Pair a classic Wyze Plug (WLPP1) over Wi-Fi on macOS (destructive)")
  .option("--scan", "Find plugs in setup mode")
  .option("--bluetooth", "With --scan, find WLPP1CFH Bluetooth plugs")
  .option("--network <ssid>", "Home Wi-Fi network for the plug")
  .option("--setup-network <ssid>", "Choose a specific plug setup network")
  .option("--wait <seconds>", "Wi-Fi setup timeout or Bluetooth scan duration")
  .option("--dry-run", "Show which plug and network would be used")
  .option("--yes", "Confirm without an interactive prompt")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { setupCommand } = await import("./cli/commands/setup.js");
    await setupCommand({ ...program.opts(), ...opts });
  });

function deviceWriteCommand(command: Command): Command {
  return command
    .option("--dry-run", "Show the change without sending it")
    .option("--yes", "Confirm without a prompt");
}

deviceWriteCommand(program.command("rename <device> <name>").description("Change a device name in Wyze (destructive)"))
  .action(async (device: string, name: string, opts) => {
    const { renameCommand } = await import("./cli/commands/admin.js");
    await renameCommand(device, name, { ...program.opts(), ...opts });
  });

deviceWriteCommand(program.command("remove <device>").description("Remove a device from the Wyze account (destructive)"))
  .action(async (device: string, opts) => {
    const { removeCommand } = await import("./cli/commands/admin.js");
    await removeCommand(device, { ...program.opts(), ...opts });
  });

const groups = program.command("groups").description("Manage Wyze device groups");
groups.command("list").description("List groups, group types and membership").action(async (opts) => {
  const { groupsCommand } = await import("./cli/commands/admin.js");
  await groupsCommand({ ...program.opts(), ...opts });
});
deviceWriteCommand(groups.command("create <name> <device...>").description("Create a group (destructive)"))
  .requiredOption("--type <id>", "Wyze group type ID")
  .action(async (name: string, devices: string[], opts) => {
    const { groupCommand } = await import("./cli/commands/admin.js");
    await groupCommand("create", name, devices, { ...program.opts(), ...opts });
  });
deviceWriteCommand(groups.command("rename <group> <name>").description("Rename a group (destructive)"))
  .action(async (group: string, name: string, opts) => {
    const { groupCommand } = await import("./cli/commands/admin.js");
    await groupCommand("rename", group, name, { ...program.opts(), ...opts });
  });
deviceWriteCommand(groups.command("members <group> <device...>").description("Replace group members (destructive)"))
  .action(async (group: string, devices: string[], opts) => {
    const { groupCommand } = await import("./cli/commands/admin.js");
    await groupCommand("members", group, devices, { ...program.opts(), ...opts });
  });
deviceWriteCommand(groups.command("delete <group>").description("Delete a group (destructive)"))
  .action(async (group: string, opts) => {
    const { groupCommand } = await import("./cli/commands/admin.js");
    await groupCommand("delete", group, undefined, { ...program.opts(), ...opts });
  });

deviceWriteCommand(program.command("light <device> <setting> <value>").description("Set brightness, white temperature, colour or Sun Match (destructive)"))
  .action(async (device: string, setting: string, value: string, opts) => {
    const { lightCommand } = await import("./cli/commands/lights.js");
    await lightCommand(device, setting, value, false, { ...program.opts(), ...opts });
  });
const lightEffect = program.command("light-effect").description("Read or change Wyze Light Strip effects");
lightEffect.command("status <device>").description("Read light strip effect settings").action(async (device: string, opts) => {
  const { lightEffectCommand } = await import("./cli/commands/lights.js");
  await lightEffectCommand(device, undefined, { ...program.opts(), ...opts });
});
deviceWriteCommand(lightEffect.command("set <device> <effect>").description("Set a light strip effect or Music Mode (destructive)"))
  .option("--direction <type>", "Effect direction: left, dispersive or gathered")
  .option("--speed <number>", "Effect speed from 1 to 10")
  .option("--sensitivity <number>", "Music sensitivity from 0 to 100")
  .option("--palette <colours>", "Comma-separated six-digit colours")
  .option("--auto-color", "Let the device choose the colours")
  .option("--music", "Enable the strip's built-in Music Mode")
  .action(async (device: string, effect: string, opts) => {
    const { lightEffectCommand } = await import("./cli/commands/lights.js");
    await lightEffectCommand(device, effect, { ...program.opts(), ...opts });
  });
const scenes = program.command("light-scenes").description("List and manage light presets");
scenes.command("list <device>").description("List light presets and saved scenes").action(async (device: string, opts) => {
  const { lightSceneCommand } = await import("./cli/commands/lights.js");
  await lightSceneCommand("list", device, undefined, undefined, { ...program.opts(), ...opts });
});
for (const [action, argument] of [["apply", "<scene>"], ["create", "<name>"], ["replace", "<scene>"], ["delete", "<scene>"]] as const) {
  const command = deviceWriteCommand(scenes.command(`${action} <device> ${argument}`).description(`Change light scenes with ${action} (destructive)`));
  if (action === "replace") command.option("--name <name>", "Give the saved scene a new name");
  command.action(async (device: string, value: string, opts) => {
    const { lightSceneCommand } = await import("./cli/commands/lights.js");
    await lightSceneCommand(action, device, value, opts.name, { ...program.opts(), ...opts });
  });
}
deviceWriteCommand(groups.command("light <group> <setting> <value>").description("Change light settings across a group (destructive)"))
  .action(async (group: string, setting: string, value: string, opts) => {
    const { lightCommand } = await import("./cli/commands/lights.js");
    await lightCommand(group, setting, value, true, { ...program.opts(), ...opts });
  });
deviceWriteCommand(groups.command("power <group> <on-or-off>").description("Change group power (destructive)"))
  .action(async (group: string, state: string, opts) => {
    const { groupPowerCommand } = await import("./cli/commands/lights.js");
    await groupPowerCommand(group, state, { ...program.opts(), ...opts });
  });

const timers = program.command("timer").description("Read or change a plug’s power countdown");
timers.command("show <device>").description("Show the active countdown").action(async (device: string, opts) => {
  const { timerCommand } = await import("./cli/commands/plug-timing.js");
  await timerCommand(device, "show", { ...program.opts(), ...opts });
});
deviceWriteCommand(timers.command("set <device> <on-or-off> <seconds>").description("Set a power countdown (destructive)"))
  .action(async (device: string, state: string, seconds: string, opts) => {
    const { timerCommand } = await import("./cli/commands/plug-timing.js");
    await timerCommand(device, "set", { ...program.opts(), ...opts }, state, seconds);
  });
deviceWriteCommand(timers.command("cancel <device>").description("Cancel the power countdown (destructive)"))
  .action(async (device: string, opts) => {
    const { timerCommand } = await import("./cli/commands/plug-timing.js");
    await timerCommand(device, "cancel", { ...program.opts(), ...opts });
  });

deviceWriteCommand(program.command("away <device> [show-on-off]").description("Check or change a plug’s Vacation Mode (destructive)"))
  .action(async (device: string, action: string | undefined, opts) => {
    const { awayCommand } = await import("./cli/commands/plug-timing.js");
    await awayCommand(device, action ?? "show", { ...program.opts(), ...opts });
  });

const schedules = program.command("schedules").description("Manage schedules saved on a supported plug");
schedules.command("list <device>").description("List the plug’s schedules").action(async (device: string, opts) => {
  const { scheduleCommand } = await import("./cli/commands/plug-timing.js");
  await scheduleCommand(device, "list", { ...program.opts(), ...opts });
});
for (const action of ["add", "set", "delete"] as const) {
  const command = deviceWriteCommand(schedules.command(action === "add" ? "add <device>" : `${action} <device> <schedule-id>`))
    .description(`${action} a plug schedule (destructive)`);
  if (action !== "delete") command.option("--data <json>", "Schedule JSON, @file or - for stdin").option("--data-file <file>", "Read the schedule from a JSON file");
  command.action(async () => {
    const { scheduleCommand } = await import("./cli/commands/plug-timing.js");
    const [device, id] = command.args;
    await scheduleCommand(device!, action, { ...program.opts(), ...command.opts() }, id);
  });
}

program.command("details <device>").description("Show firmware, signal, and available settings")
  .action(async (device: string, opts) => {
    const { detailsCommand } = await import("./cli/commands/details.js");
    await detailsCommand(device, { ...program.opts(), ...opts });
  });
const properties = program.command("properties").description("Read or write Wyze property IDs");
properties.command("get <device> [id...]").description("Read selected properties or all available properties")
  .action(async (device: string, ids: string[], opts) => {
    const { getPropertiesCommand } = await import("./cli/commands/details.js");
    await getPropertiesCommand(device, ids, { ...program.opts(), ...opts });
  });
deviceWriteCommand(properties.command("set <device> <id> <value>").description("Set one property (destructive)"))
  .action(async (device: string, id: string, value: string, opts) => {
    const { setPropertyCommand } = await import("./cli/commands/details.js");
    await setPropertyCommand(device, id, value, { ...program.opts(), ...opts });
  });
deviceWriteCommand(properties.command("set-many <device>").description("Set several properties in one request (destructive)"))
  .option("--data <json>", "Properties as JSON, @file or - for stdin")
  .option("--data-file <file>", "Read properties from a JSON file")
  .action(async (device: string, opts) => {
    const { setPropertiesCommand } = await import("./cli/commands/details.js");
    await setPropertiesCommand(device, { ...program.opts(), ...opts });
  });

for (const kind of ["usage", "energy"] as const) {
  program.command(`${kind} <device>`)
    .description(kind === "usage" ? "Read indoor plug usage or outdoor plug energy" : "Read Outdoor Plug energy consumption")
    .option("--from <date>", "Start as a UTC date or a timestamp with a time zone (default: 7 days before end)")
    .option("--to <date>", "End as a UTC date or a timestamp with a time zone (default: now)")
    .action(async (device: string, opts) => {
      const { usageCommand } = await import("./cli/commands/plug-usage.js");
      await usageCommand(device, kind, { ...program.opts(), ...opts });
    });
}

const camera = program.command("camera").description("Control cameras and save recent thumbnails");
deviceWriteCommand(camera.command("set <device> <setting> <on-or-off>").description("Change a camera setting (destructive)"))
  .action(async (device: string, setting: string, state: string, opts) => {
    const { cameraCommand } = await import("./cli/commands/cameras.js");
    await cameraCommand(device, setting, state, { ...program.opts(), ...opts });
  });
deviceWriteCommand(camera.command("thumbnail <device> <output>").description("Save a recent camera thumbnail (destructive)"))
  .action(async (device: string, output: string, opts) => {
    const { thumbnailCommand } = await import("./cli/commands/cameras.js");
    await thumbnailCommand(device, output, { ...program.opts(), ...opts });
  });
for (const [action, description] of [
  ["snapshot", "Save a frame from the live camera feed"], ["record", "Record a live camera feed to a Matroska video file"],
] as const) {
  const command = deviceWriteCommand(camera.command(`${action} <device> <output>`).description(`${description} (destructive)`))
    .option("--relay", "Allow a Wyze video relay when direct access fails")
    .option("--substream", "Request the lower-resolution feed")
    .option("--timeout <seconds>", "Time limit for the video connection (default 25)");
  if (action === "record") command.option("--seconds <seconds>", "Video recording length in seconds", "30");
  command.action(async (device: string, output: string, opts) => {
    const { captureCommand } = await import("./cli/commands/cameras.js");
    await captureCommand(device, output, { ...program.opts(), ...opts });
  });
}

const events = program.command("events").description("List Wyze events and retrieve recordings");
function eventRange(command: Command) {
  return command.option("--from <time>", "Start as UTC date or timestamp with a time zone")
    .option("--to <time>", "End as UTC date or timestamp with a time zone");
}
eventRange(events.command("list").description("List camera and sensor events"))
  .option("--device <device>", "Limit the list to one device")
  .option("--count <count>", "Maximum number of events (1–20)")
  .option("--value <codes>", "Comma-separated event codes")
  .option("--tags <codes>", "Comma-separated tag codes")
  .option("--oldest", "List oldest events first")
  .action(async (opts) => {
    const { eventsCommand } = await import("./cli/commands/events.js");
    await eventsCommand({ ...program.opts(), ...opts });
  });
deviceWriteCommand(events.command("mark <device> <event-id>").description("Mark an event as read or unread (destructive)"))
  .option("--unread", "Mark it unread")
  .action(async (device: string, id: string, opts) => {
    const { eventMarkCommand } = await import("./cli/commands/events.js");
    await eventMarkCommand(device, id, { ...program.opts(), ...opts });
  });
eventRange(deviceWriteCommand(events.command("download <device> <event-id> <output>").description("Save an event recording (destructive)")))
  .action(async (device: string, id: string, output: string, opts) => {
    const { eventDownloadCommand } = await import("./cli/commands/events.js");
    await eventDownloadCommand(device, id, output, { ...program.opts(), ...opts });
  });

const garage = program.command("garage").description("Trigger a Wyze camera’s garage controller");
deviceWriteCommand(garage.command("trigger <camera>").description("Trigger the attached garage door (destructive)"))
  .action(async (device: string, opts) => {
    const { garageCommand } = await import("./cli/commands/cameras.js");
    await garageCommand(device, { ...program.opts(), ...opts });
  });

const homes = program.command("homes").description("Manage Wyze homes and their devices");
homes.command("list", { isDefault: true }).description("List Wyze homes and their devices").action(async (opts) => {
  const { homeListCommand } = await import("./cli/commands/account-devices.js");
  await homeListCommand({ ...program.opts(), ...opts });
});
for (const [action, syntax] of [
  ["create", "create <name>"], ["rename", "rename <home> <name>"],
  ["members", "members <home> [devices...]"], ["location", "location <home>"], ["delete", "delete <home>"],
] as const) {
  const command = deviceWriteCommand(homes.command(syntax).description(`Change Wyze homes with ${action} (destructive)`));
  if (action === "create" || action === "location") command
    .option("--data <json>", "Home location JSON, @file or - for stdin").option("--data-file <file>", "Read home location from a file");
  if (action === "rename" || action === "members") {
    command.action(async (id: string, input: string | string[], opts) => {
      const { homeChangeCommand } = await import("./cli/commands/account-devices.js");
      await homeChangeCommand(action, id, input, { ...program.opts(), ...opts });
    });
  } else {
    command.action(async (id: string, opts) => {
      const { homeChangeCommand } = await import("./cli/commands/account-devices.js");
      await homeChangeCommand(action, id, undefined, { ...program.opts(), ...opts });
    });
  }
}
const share = program.command("share").description("Manage Wyze device sharing");
const rooms = program.command("rooms").description("Manage rooms for Wyze Sense Climate Sensors");
rooms.command("list").description("List Wyze Sense rooms").action(async (opts) => {
  const { roomCommand } = await import("./cli/commands/account-devices.js");
  await roomCommand("list", "", undefined, { ...program.opts(), ...opts });
});
for (const action of ["create", "delete"] as const) {
  deviceWriteCommand(rooms.command(`${action} <room>`).description(`Change a Sense room with ${action} (destructive)`)).action(async (id: string, opts) => {
    const { roomCommand } = await import("./cli/commands/account-devices.js");
    await roomCommand(action, id, undefined, { ...program.opts(), ...opts });
  });
}
deviceWriteCommand(rooms.command("assign <room> <sensor>").description("Assign a Climate Sensor to a Sense room (destructive)")).action(async (id: string, sensor: string, opts) => {
  const { roomCommand } = await import("./cli/commands/account-devices.js");
  await roomCommand("assign", id, sensor, { ...program.opts(), ...opts });
});
for (const action of ["list", "inbox"] as const) {
  share.command(action).description(`Read the Wyze sharing ${action}`).action(async (opts) => {
    const { shareListCommand } = await import("./cli/commands/account-devices.js");
    await shareListCommand(action, { ...program.opts(), ...opts });
  });
}
for (const action of ["add", "invite", "revoke"] as const) {
  deviceWriteCommand(share.command(`${action} <device> <recipient>`).description(`Change shared device access with ${action} (destructive)`))
    .action(async (id: string, user: string, opts) => {
      const { shareDeviceCommand } = await import("./cli/commands/account-devices.js");
      await shareDeviceCommand(action, id, user, { ...program.opts(), ...opts });
    });
}
for (const action of ["accept", "decline", "cancel"] as const) {
  deviceWriteCommand(share.command(`${action} <invitation>`).description(`Change an invitation with ${action} (destructive)`))
    .action(async (id: string, opts) => {
      const { shareAnswerCommand } = await import("./cli/commands/account-devices.js");
      await shareAnswerCommand(action, id, { ...program.opts(), ...opts });
    });
}
const firmware = program.command("firmware").description("Read Wyze firmware versions and available updates");
for (const action of ["check", "current", "status", "update"] as const) {
  const command = firmware.command(`${action} <device>`);
  if (action === "update") deviceWriteCommand(command.description("Install an official firmware update (destructive)"));
  else command.description(`Read firmware ${action} information`);
  if (action === "status" || action === "update") command.requiredOption("--firmware-version <version>", "Firmware version from firmware check");
  command.action(async (id: string, opts) => {
    const { firmwareCommand } = await import("./cli/commands/account-devices.js");
    await firmwareCommand(action, id, opts.firmwareVersion, { ...program.opts(), ...opts });
  });
}
const monitoring = program.command("monitoring").description("Read or change Wyze Home Monitoring");
for (const action of ["list", "status", "home", "away", "disarm", "cancel-alarm"] as const) {
  const command = monitoring.command(action);
  if (action === "list" || action === "status") command.description(`Read Home Monitoring ${action}`);
  else deviceWriteCommand(command.description(`Change Home Monitoring with ${action} (destructive)`));
  if (action !== "list") command.option("--system <id>", "Choose a monitoring system");
  command.action(async (opts) => {
    const { monitoringCommand } = await import("./cli/commands/account-devices.js");
    await monitoringCommand(action, { ...program.opts(), ...opts });
  });
}
program.command("sensor <device>").description("Read a contact, motion or climate sensor").action(async (id: string, opts) => {
  const { sensorCommand } = await import("./cli/commands/smart-devices.js");
  await sensorCommand(id, { ...program.opts(), ...opts });
});
deviceWriteCommand(program.command("switch <device> [setting] [value]").description("Read or change a wall switch (destructive)"))
  .action(async (id: string, setting: string | undefined, value: string | undefined, opts) => {
    const { switchCommand } = await import("./cli/commands/smart-devices.js");
    await switchCommand(id, setting, value, { ...program.opts(), ...opts });
  });

const thermostat = program.command("thermostat").description("Manage Wyze thermostat settings and schedules");
thermostat.command("status <device>").description("Read temperature and operating state").action(async (id: string, opts) => {
  const { thermostatCommand } = await import("./cli/commands/smart-devices.js");
  await thermostatCommand(id, "status", undefined, { ...program.opts(), ...opts });
});
for (const setting of ["mode", "fan", "preset", "comfort", "lock-controls", "hold"] as const) {
  deviceWriteCommand(thermostat.command(`${setting} <device> <value>`).description(`Change thermostat ${setting} (destructive)`))
    .action(async (id: string, value: string, opts) => {
      const { thermostatCommand } = await import("./cli/commands/smart-devices.js");
      await thermostatCommand(id, setting, value, { ...program.opts(), ...opts });
    });
}
deviceWriteCommand(thermostat.command("temperature <device>").description("Change heating and cooling setpoints (destructive)"))
  .requiredOption("--heat <number>", "Heating setpoint").requiredOption("--cool <number>", "Cooling setpoint")
  .requiredOption("--unit <F-or-C>", "Match the thermostat’s current unit")
  .action(async (id: string, opts) => {
    const { thermostatCommand } = await import("./cli/commands/smart-devices.js");
    await thermostatCommand(id, "temperature", undefined, { ...program.opts(), ...opts });
  });
const thermostatSchedule = thermostat.command("schedule").description("Show or replace a thermostat schedule");
thermostatSchedule.command("show <device>").description("Read the saved schedule").action(async (id: string, opts) => {
  const { thermostatScheduleCommand } = await import("./cli/commands/smart-devices.js");
  await thermostatScheduleCommand(id, "show", { ...program.opts(), ...opts });
});
deviceWriteCommand(thermostatSchedule.command("set <device>").description("Replace the saved schedule (destructive)"))
  .option("--data <json>", "Schedule JSON, @file or - for stdin").option("--data-file <file>", "Read the schedule from a file")
  .action(async (id: string, opts) => {
    const { thermostatScheduleCommand } = await import("./cli/commands/smart-devices.js");
    await thermostatScheduleCommand(id, "set", { ...program.opts(), ...opts });
  });

const locks = program.command("lock").description("Read or control a Wyze lock");
eventRange(locks.command("history <device>").description("Read activity from the original Wyze Lock"))
  .option("--count <number>", "Maximum entries (1–100, default 20)")
  .option("--offset <number>", "Skip this many newer entries")
  .action(async (id: string, opts) => {
    const { lockCommand } = await import("./cli/commands/smart-devices.js");
    await lockCommand(id, "history", { ...program.opts(), ...opts });
  });
for (const action of ["status", "lock", "unlock"] as const) {
  const command = locks.command(`${action} <device>`);
  if (action !== "status") deviceWriteCommand(command.description(`${action} the door (destructive)`));
  else command.description("Read the lock and door state");
  command.action(async (id: string, opts) => {
    const { lockCommand } = await import("./cli/commands/smart-devices.js");
    await lockCommand(id, action, { ...program.opts(), ...opts });
  });
}
eventRange(deviceWriteCommand(program.command("vacuum <device> [action] [value]").description("Read maps or control a Wyze vacuum (destructive)")))
  .addHelpText("after", "\nActions: status, maps, current-map, position, history, start, stop, pause, dock, rooms, map, select-map, suction")
  .action(async (id: string, action: string | undefined, value: string | undefined, opts) => {
    const { vacuumCommand } = await import("./cli/commands/smart-devices.js");
    await vacuumCommand(id, action ?? "status", value, { ...program.opts(), ...opts });
  });
eventRange(program.command("scale <device> [action]").description("Read Wyze Scale measurements or family members"))
  .option("--member <id>", "Filter to one family member")
  .action(async (id: string, action: string | undefined, opts) => {
    const { scaleCommand } = await import("./cli/commands/smart-devices.js");
    await scaleCommand(id, action ?? "latest", { ...program.opts(), ...opts });
  });

for (const power of ["on", "off"] as const) {
  program
    .command(`${power} <device>`)
    .description(`Turn a Wyze plug or light ${power} (destructive)`)
    .option("--dry-run", "Show the device without sending a power command")
    .option("--yes", "Confirm without an interactive prompt")
    .option("--account <name>", "Named account (default: default)")
    .action(async (device: string, opts) => {
      const { powerCommand } = await import("./cli/commands/devices.js");
      await powerCommand(device, power, { ...program.opts(), ...opts });
    });
}

program.parseAsync(process.argv).catch(async (error: unknown) => {
  const { resolveFormat } = await import("./cli/output.js");
  const { InterruptedError, safeErrorMessage } = await import("./errors.js");

  // Ctrl-C at a prompt: a person is at the terminal and knows why it stopped.
  if (error instanceof InterruptedError) {
    console.error(error.message);
    process.exitCode = 130;
    return;
  }

  const raw = error instanceof Error ? error.message : String(error);
  const message = safeErrorMessage(raw);
  // Login and config failures carry a next step. Printing the cause without it
  // leaves the user guessing.
  const rawHint = (error as { hint?: unknown })?.hint;
  const hint = typeof rawHint === "string" && rawHint ? rawHint : undefined;

  // --verbose adds the stack. In json it goes INSIDE the envelope, not as a
  // second stderr write, so stderr stays parseable as one object.
  const verbose = Boolean(program.opts().verbose);
  const stack = verbose && error instanceof Error ? error.stack : undefined;

  if (resolveFormat(program.opts()) === "json") {
    console.error(
      JSON.stringify({
        error: true,
        message,
        ...(hint ? { hint } : {}),
        ...(stack ? { stack: safeErrorMessage(stack) } : {}),
      })
    );
  } else {
    console.error(`Error: ${message}`);
    if (hint) console.error(hint);
    if (stack) console.error(safeErrorMessage(stack));
  }

  // exitCode, not process.exit: exit() can cut off output still buffered for a pipe.
  process.exitCode = 1;
});
