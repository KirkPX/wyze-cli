# wyze-cli

[![CI](https://github.com/KirkPX/wyze-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/KirkPX/wyze-cli/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Control and check Wyze plugs, lights, cameras and other devices from the terminal.

```bash
wyze devices                          # every device, with its state
wyze off "Patio plug" --dry-run       # preview a change, send nothing
wyze light "Desk lamp" brightness 40
wyze doctor                           # what is offline, and why
```

Runs on macOS, Windows and Linux. Output is readable at a terminal and JSON in a pipe, every
change can be previewed or blocked, and your sign-in stays in the system keychain.

Unofficial: this project is not affiliated with Wyze. Automated tests run on macOS, Windows and Linux, but nobody has tried it on a real Windows computer yet.

## Install

You need **Node.js 22.18, 24.11 or newer** and Git.

```bash
cd ~
git clone https://github.com/KirkPX/wyze-cli.git
cd wyze-cli
npm run setup
wyze login
```

`cd ~` puts the tool in your home folder. A PowerShell window can open in a system folder,
where the clone would fail or be hard to find. To update later:

```bash
cd ~/wyze-cli
git pull
npm run setup
```

`npm run setup` installs, builds, links, and then tells you where you stand. If the
`wyze` command is not reachable yet, it says so and prints the fix.

On Windows, install Node and Git with `winget install OpenJS.NodeJS.LTS Git.Git`, then use
a **new** PowerShell window, because an open window keeps the old PATH. You need no compiler.

## Sign in

Sign in to the Wyze Developer API Console. Create an API key or use your existing key. You need the **Key ID**, the **API key**, and your Wyze account email and password. Wyze issues one key per account, valid for one year. [Wyze Developer API Console](https://developer-api-console.wyze.com/#/apikey/view) · [Wyze API key guide](https://support.wyze.com/hc/en-us/articles/16129834216731-Creating-an-API-Key)

Run `wyze login --paste` to enter the four values in the terminal. To pipe them in, supply one JSON object with `email`, `password`, `keyId` and `apiKey`. The CLI checks the sign-in with Wyze before it saves it.

If the developer key is already in the CLI’s credential store, `wyze login --paste` needs only the Wyze email and password. Use `--force` to enter a new key pair.

The CLI refreshes saved sign-in tokens and signs in again when the refresh token expires. When the developer key expires or the password changes, run `wyze login --force` with the updated values. Account sign-in and key creation take place in Wyze. If your account uses a sign-in provider, it needs a Wyze account password for the developer flow.

For automation, supply `WYZE_EMAIL`, `WYZE_PASSWORD`, `WYZE_KEY_ID` and `WYZE_API_KEY` to the process. Run `wyze login` with those values once to save the sign-in. Other commands use the environment values for that process only.

## Configure

Most people can use the defaults. Use `wyze config show` to see your settings. Set `wyze config set readOnly true` to block device changes. See [Settings and credential storage](docs/configuration.md).

## First command

```sh
wyze devices
wyze status "Patio plug"
wyze doctor
wyze off "Patio plug" --dry-run
```

Use a device ID if two devices have the same name. `wyze devices --type Camera` shows only cameras. Cameras and other device types can appear in the list even when power control is unavailable for them.

## Commands

| Command | What it does |
|---|---|
| `wyze whoami` | Check which account the CLI is using. |
| `wyze devices` | List devices with their names, models and cloud state. |
| `wyze status <device>` | Show one device. |
| `wyze on <device>`, `wyze off <device>` | Send a power command to a supported plug or light. Use `--dry-run` to preview or `--yes` to confirm in a script. |
| `wyze doctor --device <device>` | Check the sign-in and one device. |
| `wyze doctor --install` | Check the install without contacting Wyze. |

### Plug timers and schedules

Use `wyze timer show <device>`, `wyze timer set <device> <on-or-off> <seconds>`, or `wyze timer cancel <device>` to control the power countdown. Use `wyze away <device> [show|on|off]` for Vacation Mode.

Use `wyze schedules list <device>` to read schedules stored on a supported plug. Use `schedules add <device> --data-file <file>`, `schedules set <device> <id> --data-file <file>`, or `schedules delete <device> <id>` to change them. The JSON body takes the schedule fields returned by `schedules list --json`. The classic WLPP1 uses cloud Automations for recurring schedules.

For every write, use `--dry-run` to preview it or `--yes` to confirm it in a script.

### Device names

Use `wyze rename <device> <name>` to change a device’s name in the Wyze account. Preview it with `--dry-run` or confirm it in a script with `--yes`. Use `wyze remove <device>` to remove a device from the account. You may need to pair it again to bring it back.

### Device groups

Use `wyze groups list --json` to see names, IDs, group types and devices. Create a group with `wyze groups create <name> <device...> --type <id>`. Use `groups rename`, `groups members` or `groups delete` to change a group. `groups members` replaces the full membership list.

### Lights

Use `wyze light <device> brightness <0-100>`, `light <device> white <1800-6500>` (in kelvin), `light <device> color <RRGGBB>`, or `light <device> sun-match <on-or-off>`. Use `wyze groups light <group> <setting> <value>` to change matching lights together, or `wyze groups power <group> <on-or-off>` for group power.

Use `wyze light-scenes list <device>` to find presets and saved scenes for a colour bulb or light strip. Pass a scene ID to `light-scenes apply <device> <scene>`. Use `light-scenes create <device> <name>` to save the current settings. Use `light-scenes replace <device> <scene>` to update the settings, or `light-scenes delete <device> <scene>` to remove the scene.

Use `wyze light-effect status <device>` to read effect settings on a Wyze Light Strip or Light Strip Pro. Set an effect with `wyze light-effect set <device> <effect>`. Effects include `shadow`, `leap`, `flicker`, `marquee`, `color-focus`, `water`, `sea-wave`, `shooting-star`, and `starlight`. Add `--music` to use the strip’s Music Mode. Use `--dry-run` to preview the change and `--help` to see the colour, speed, sensitivity, and direction options.

### Device details and properties

`wyze details <device>` shows firmware, signal, Wi-Fi, and available settings. Signal strength uses dBm, the unit Wyze reports. Use `wyze properties get <device> [id...]` to read specific Wyze property IDs or list all available settings.

Use `wyze properties set <device> <id> <value>` to change a property. To send several changes in one request, use `wyze properties set-many <device> --data-file <file>`. Supply an array of objects with `pid` and `pvalue` fields.

### Plug usage and energy

Use `wyze usage <device> --from 2026-12-01 --to 2026-12-08` to read hourly usage totals. Indoor plugs report minutes on. Outdoor plugs report watt-hours and the total in kilowatt-hours. Use `wyze energy <device>` to request outdoor energy. One outdoor reading covers both outlets. Dates are in UTC unless you supply a timestamp with a time zone. The default range is the last seven days.

### Cameras, garage doors, and events

Use `wyze camera set <device> <setting> <on-or-off>`. Settings are `power`, `motion`, `recording`, `notifications`, `sound`, `light`, and `siren`. Available settings depend on the camera. Use `wyze camera thumbnail <device> <output>` to save its most recent thumbnail when Wyze supplies one. Use `wyze garage trigger <camera>` for a camera with an attached garage controller. This sends the trigger. It can open or close the door depending on its current state.

Use `wyze camera snapshot <device> <output> --yes` to save a JPEG from a live Wyze Web View feed. Install FFmpeg on your PATH. Use `--substream` for a lower-resolution feed or `--relay` if the direct connection fails. The command requires a compatible camera with Web View access. [Wyze Web View](https://support.wyze.com/hc/en-us/articles/4410968629275-What-is-Wyze-Web-View)

Use `wyze camera record <device> <output.mkv> --seconds 30 --yes` to save live video without sound. The length can be 2 to 3,600 seconds. The same feed and connection options apply.

Use `wyze events list` to see events. Pass `--device`, `--from`, and `--to` to narrow the search. Use `wyze events download <device> <event-id> <output>` to save a recording. Use `wyze events mark <device> <event-id>` to mark it read, or add `--unread`. Downloads create a new file.

### Homes, sharing and firmware

- `wyze homes list` shows homes and their devices. Use `homes rename <home> <name>`, `homes members <home> [devices...]` or `homes delete <home>` to make changes. The members command replaces the full device list. Use `homes create <name> --data-file <file>` or `homes location <home> --data-file <file>` with a JSON object containing `address1`, `city`, `state`, `zipcode`, `latitude`, and `longitude`. Include `address2` when needed.
- `wyze rooms list` reads the rooms available to Wyze Sense Climate Sensors through the same request as the Android setup screen. Use `rooms create <name>`, `rooms assign <room> <sensor>`, or `rooms delete <room>` to change them.
- `wyze share list` shows recipients and `wyze share inbox` shows invitation IDs. Use `share add <device> <username>` or `share invite <device> <email>` to grant or invite access. Use `share revoke <device> <username>` to remove access. Use `share accept`, `share decline` or `share cancel` with a numeric invitation ID.
- `wyze firmware check <device>` lists available updates. Use `firmware current <device>` for the current version, or `firmware status <device> --firmware-version <version>` to check an update's progress.
- On a Wyze Robot Vacuum (JA_RO2), use `wyze firmware update <device> --firmware-version <version> --yes` to start an official update from the list.
- `wyze monitoring list` shows monitoring systems and `wyze monitoring status` reads the current mode. Choose `home`, `away`, `disarm`, or `cancel-alarm` to change it. Pass `--system <id>` when the account has more than one system.

### Other Wyze devices

- `wyze sensor <device>` shows contact, motion, battery or climate readings when the sensor supplies them.
- `wyze switch <device>` reads the relay, indicator, Vacation Mode and gesture settings. Add `power`, `smart`, `led` or `vacation` followed by `on` or `off` to change a setting.
- `wyze thermostat status <device>` shows current temperature and mode. Set `mode`, `fan`, `preset`, or `temperature` in the thermostat command. For a temperature change pass both setpoints and the current unit. Use `thermostat schedule show` to read the schedule and `thermostat schedule set --data-file` to replace it.
- Use `wyze thermostat hold <device> <timestamp-or-clear>` to keep the current setpoints or resume the schedule. Include a time zone in the timestamp. Use `thermostat lock-controls <device> <on-or-off>` to change access from the thermostat itself, and `thermostat comfort <device> <1-to-5>` to change the comfort balance.
- `wyze lock status <device>` reads the lock and door state of the original Wyze Lock (YD.LO1) with a Wi-Fi gateway. Use `wyze lock lock` or `wyze lock unlock` to change it.
- `wyze lock history <device>` shows recent lock activity. Use `--from` and `--to` to choose a date range, and `--count` and `--offset` to read more entries.
- `wyze vacuum <device>` reads the vacuum state. Actions include `start`, `stop`, `pause`, `dock`, `maps`, `current-map`, `position`, and `map`. Use `rooms <id,id>` to clean selected rooms, `select-map <id>` to change maps, and `suction <quiet-or-standard-or-strong>` to change suction. Use `history` with `--from` and `--to` to read up to 20 recent cleaning records in the period.
- `wyze scale <device> latest` reads the latest record. Use `records` with a date range or `members` to list members.

### Pair a classic Wyze Plug

On macOS, `wyze setup --scan` looks for the temporary Wi-Fi network of a classic WLPP1 plug in pairing mode. Sign in to Wyze and connect the Mac to the 2.4 GHz network that the plug should join. Use `wyze setup --network "MyHome IoT" --dry-run` to check the target. Run it again without `--dry-run` to pair the plug. If more than one setup network is visible, specify its name with `--setup-network`.

Setup temporarily switches the Mac to the plug’s network, then rejoins the original Wi-Fi. The CLI prompts for the Wi-Fi password or reads `WYZE_WIFI_PASSWORD` for a script. Install Apple’s Command Line Tools. If macOS hides the Wi-Fi details, enable Location Services for the app running Wyze before pairing. A scan can show the plug’s network name even if macOS hides its access point address (`bssid` is `null` in JSON).

Use `wyze setup --bluetooth --scan` to identify WLPP1CFH plugs in pairing mode. Give your terminal Bluetooth access in macOS and sign in to Wyze. This checks for the plug and shows its hardware address. Joining the WLPP1CFH to Wi-Fi and binding it to the account are pending.

### Use with home-cli

[home-cli](https://github.com/KirkPX/home-cli) checks devices from several brands in one command. Run `home devices import --dry-run` to see what Home would add, then run `home devices import` to add the devices. Home joins Wyze devices to router records by hardware address, also called a MAC address. Devices without a MAC address still appear in the Wyze device list.

## Output

Every command prints **human-readable** output in a terminal and **JSON** when the output
is piped or redirected, or when you pass `--json`. A command that fails leaves stdout
empty and prints the reason on stderr. `wyze doctor` is the exception: when a check fails it exits 1 and still prints its report on stdout.

## Safety

Commands that change data:

- refuse to run in read-only mode (`--read-only`, `WYZE_READ_ONLY=1`, or `"readOnly": true` in the settings file)
- ask for confirmation, or take `--yes` to skip the question
- never ask in `--json` or non-interactive mode: pass `--yes`
- support `--dry-run` to preview without changing anything

## Troubleshooting

- If sign-in fails, check that the four values belong to the same Wyze account. If the developer key has expired, replace it in the Wyze console and sign in again.
- If a device is offline, check power and Wi-Fi. Reconnect or pair it in the Wyze app, then run `wyze doctor` again. `wyze doctor --repair` reports the steps you can take.
- If Home cannot run Wyze, check `wyze doctor --install` and make sure both commands use the same command path.
- **"running scripts is disabled on this system"** (PowerShell): the execution policy blocks npm's `.ps1` launcher. Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## Uninstall

```bash
wyze logout                    # removes the saved sign-in; run this first
npm uninstall -g wyze-cli
```

Then delete the `~/wyze-cli` folder. The settings file stays. `wyze config path` shows where it is,
before you uninstall.

## Develop

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE). To report a security problem, see [SECURITY.md](SECURITY.md).
