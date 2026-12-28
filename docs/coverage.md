91 of 103 covered, 15 proven live

# Wyze CLI coverage

The table tracks capabilities identified in the fleet gap list, the Wyze Android app, and the open client references. A row counts as covered when a command, fake-backed verification, and documentation exist. Live proof requires a real Wyze account or device.

| Capability | API (local/cloud) | Command | Tested with fakes | Proven live |
|---|---|---|---|---|
| Developer sign-in | Cloud | `login --paste`, environment | Yes | Yes |
| Reuse a saved session across commands | Local and cloud | `devices`, `doctor` and other cloud reads | Yes | Yes |
| Token refresh and renewed sign-in | Cloud | Automatic | Yes | No |
| Device inventory | Cloud | `devices` | Yes | Yes |
| Device status | Cloud | `status` | Yes | Yes |
| Check the install and cloud connection, and report device faults | Local and cloud | `doctor`, `doctor --install` | Yes | Yes |
| Plug and light power | Cloud | `on`, `off` | Yes | No |
| Scan for classic WLPP1 setup networks | Local | `setup --scan` | Yes | Yes |
| WLPP1 Wi-Fi provisioning and account binding | Local and cloud | `setup` | Yes | No |
| Detect a WLPP1CFH in Bluetooth pairing mode | Local and cloud | `setup --bluetooth --scan` | Yes | No |
| WLPP1CFH Bluetooth provisioning and account binding | Local and cloud | Pending | No | No |
| Read existing countdown | Cloud | `timer show` | Yes | No |
| Set countdown | Cloud | `timer set` | Yes | No |
| Cancel countdown | Cloud | `timer cancel` | Yes | No |
| Read Vacation Mode | Cloud | `away <device>` | Yes | No |
| Change Vacation Mode | Cloud | `away <device> on\|off` | Yes | No |
| List schedules stored on a plug | Cloud | `schedules list` | Yes | No |
| Add a schedule stored on a plug | Cloud | `schedules add` | Yes | No |
| Edit a schedule stored on a plug | Cloud | `schedules set` | Yes | No |
| Delete a schedule stored on a plug | Cloud | `schedules delete` | Yes | No |
| List cloud Automations | Cloud | Pending | No | No |
| Create cloud Automations | Cloud | Pending | No | No |
| Edit or enable cloud Automations | Cloud | Pending | No | No |
| Delete cloud Automations | Cloud | Pending | No | No |
| Run a cloud shortcut | Cloud | Pending | No | No |
| Rename a device | Cloud | `rename` | Yes | No |
| Remove a device | Cloud | `remove` | Yes | No |
| List device groups | Cloud | `groups list` | Yes | Yes |
| Create a device group | Cloud | `groups create` | Yes | No |
| Rename a device group | Cloud | `groups rename` | Yes | No |
| Change group members | Cloud | `groups members` | Yes | No |
| Delete a device group | Cloud | `groups delete` | Yes | No |
| Control group power | Cloud | `groups power` | Yes | No |
| Control group lights | Cloud | `groups light` | Yes | No |
| List homes and their devices | Cloud | `homes` | Yes | Yes |
| List Wyze Sense rooms | Cloud | `rooms list` | Yes | No |
| Create homes | Cloud | `homes create` | Yes | No |
| Create Wyze Sense rooms | Cloud | `rooms create` | Yes | No |
| Rename homes | Cloud | `homes rename` | Yes | No |
| Rename rooms | Cloud | Pending | No | No |
| Change device membership in a home | Cloud | `homes members` | Yes | No |
| Assign a Wyze Sense Climate Sensor to a room | Cloud | `rooms assign` | Yes | No |
| Remove a Climate Sensor from a room | Cloud | Pending | No | No |
| Change a home location | Cloud | `homes location` | Yes | No |
| Delete homes | Cloud | `homes delete` | Yes | No |
| Delete Wyze Sense rooms | Cloud | `rooms delete` | Yes | No |
| Firmware, hardware, signal and network details | Cloud | `details` | Yes | Yes |
| Read individual or multiple settings | Cloud | `properties get` | Yes | Yes |
| Set a property | Cloud | `properties set` | Yes | No |
| Set multiple properties | Cloud | `properties set-many` | Yes | No |
| Check for firmware updates | Cloud | `firmware check` | Yes | Yes |
| Read current firmware version and update progress | Cloud | `firmware current, status` | Yes | Yes |
| Start an official firmware update on the Wyze Robot Vacuum (JA_RO2) | Cloud | `firmware update` | Yes | No |
| Start firmware updates for other models | Local and cloud | Pending | No | No |
| Indoor plug on-time | Cloud | `usage` | Yes | No |
| Outdoor plug energy | Cloud | `energy` | Yes | No |
| Bulb brightness | Cloud | `light ... brightness` | Yes | No |
| Bulb white temperature | Cloud | `light ... white` | Yes | No |
| Bulb colour | Cloud | `light ... color` | Yes | No |
| Bulb Sun Match | Cloud | `light ... sun-match` | Yes | No |
| List and apply bulb and light strip scenes | Cloud | `light-scenes list, apply` | Yes | No |
| Save, replace and delete a light scene | Cloud | `light-scenes create, replace, delete` | Yes | No |
| Read light strip effect settings | Cloud | `light-effect status` | Yes | No |
| Change light strip animation and Music Mode | Cloud | `light-effect set` | Yes | No |
| Read wall switch relay, settings and gestures | Cloud | `switch <device>` | Yes | No |
| Change wall switch relay, LED and settings | Cloud | `switch <device> <setting> on/off` | Yes | No |
| Read original Wyze Lock and door state | Cloud | `lock status` | Yes | No |
| Read original Wyze Lock activity | Cloud | `lock history` | Yes | No |
| Lock the original Wyze Lock | Cloud | `lock lock` | Yes | No |
| Unlock the original Wyze Lock | Cloud | `lock unlock` | Yes | No |
| Read contact, motion and climate sensor state | Cloud | `sensor` | Yes | No |
| Read thermostat temperature and operating state | Cloud | `thermostat status` | Yes | No |
| Set thermostat mode, temperature, fan and preset | Cloud | `thermostat mode, temperature, fan, preset` | Yes | No |
| Read and edit thermostat schedules | Cloud | `thermostat schedule show, set` | Yes | No |
| Hold thermostat setpoints and resume the schedule | Cloud | `thermostat hold` | Yes | No |
| Change the thermostat’s physical controls lock and comfort balance | Cloud | `thermostat lock-controls, comfort` | Yes | No |
| Camera power | Cloud | `camera set ... power` | Yes | No |
| Camera motion detection and recording | Cloud | `camera set ... motion or recording` | Yes | No |
| Camera sound and push notifications | Cloud | `camera set ... sound or notifications` | Yes | No |
| Camera lights and siren | Cloud | `camera set ... light or siren` | Yes | No |
| Latest camera thumbnail | Cloud | `camera thumbnail` | Yes | No |
| Save a live camera snapshot | Local and cloud | `camera snapshot` | Yes | No |
| Record live camera video to a file | Local and cloud | `camera record` | Yes | No |
| Camera audio and an ongoing live feed | Local and cloud | Pending | No | No |
| List recorded camera and sensor events | Cloud | `events list` | Yes | Yes |
| Download an event recording | Cloud | `events download` | Yes | No |
| Mark events read or unread | Cloud | `events mark` | Yes | No |
| Garage door trigger | Cloud | `garage trigger` | Yes | No |
| Garage door status | Cloud | Pending | No | No |
| List Home Monitoring systems | Cloud | `monitoring list` | Yes | Yes |
| Read Home Monitoring system status | Cloud | `monitoring status` | Yes | No |
| Arm or disarm Home Monitoring | Cloud | `monitoring home, away, disarm` | Yes | No |
| Cancel a Home Monitoring alarm | Cloud | `monitoring cancel-alarm` | Yes | No |
| Vacuum status and cleaning controls | Cloud | `vacuum status, start, stop, pause, dock` | Yes | No |
| Vacuum maps and room selection | Cloud | `vacuum maps, current-map, position, map, rooms` | Yes | No |
| Vacuum cleaning history | Cloud | `vacuum history` | Yes | No |
| Select the active vacuum map | Cloud | `vacuum select-map` | Yes | No |
| Change vacuum suction | Cloud | `vacuum suction` | Yes | No |
| Vacuum spot cleaning by area | Cloud | Pending | No | No |
| Scale measurements and family members | Cloud | `scale latest, records, members` | Yes | No |
| List people and invitations for shared devices | Cloud | `share list, inbox` | Yes | Yes |
| Share a device or revoke access | Cloud | `share add, invite, revoke` | Yes | No |
| Accept, decline or cancel a sharing invitation | Cloud | `share accept, decline, cancel` | Yes | No |

## Pending app requests

- Cloud Automations and shortcuts. The signed Android app shows the paths and request fields. A signed-in app capture is needed to confirm the supported way to sign those requests.
- WLPP1CFH setup. The scan matches Wyze’s product identifiers. Completing setup still needs a signed-in capture of the Bluetooth challenge, Wi-Fi handoff, and Wyze account binding.
- Sense room rename and removal. The app lists those routes. A capture is needed to confirm the fields for these changes.
- Other device firmware updates. The supported update request depends on the model. Capture the update for each model before sending firmware commands.
- Camera audio and continuous viewing. The recorded clip uses the Web View video connection. A compatible camera is needed to establish the audio negotiation and session behavior.
- Garage door status and vacuum area cleaning. Capture the position report on the Wyze garage controller and a map area request on a vacuum that supports spot cleaning.

Sources for app behavior and supported models. [Wyze app](https://support.wyze.com/hc/en-us/articles/6658691642011-How-do-I-use-the-Wyze-app/) · [Wyze Web View](https://support.wyze.com/hc/en-us/articles/4410968629275-What-is-Wyze-Web-View) · [Wyze SDK](https://wyze-sdk.readthedocs.io/en/latest/) · [wyze-node](https://github.com/noelportugal/wyze-node)
