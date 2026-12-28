# Changelog

## 0.1.3

- Update the library that keeps your sign-in in the system keychain. `werift` and `ws` are updated too.

## 0.1.2

- Install and update with one line, with no Git and no build. See the README.
- Error messages hide sign-in tokens and keys, as well as a password inside an address.

## 0.1.1

- A service that asks for a wait of more than a minute no longer makes the command sit silent. It stops
  and says the service is limiting requests.
- The README opens with real commands and follows the same order as the other CLIs.

## 0.1.0

- Sign in with a Wyze developer key. Refresh the saved session automatically.
- List devices, check cloud state and control supported plugs and lights.
- Report device health to other programs through `wyze doctor --json`.
- Set plug countdowns and Vacation Mode. Manage schedules stored on supported plugs.
- Show firmware, signal, and settings. Read and write device properties.
- Read indoor plug on-time and Outdoor Plug energy by hour.
