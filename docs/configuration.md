# Configuration

Most people need no configuration: `wyze login` stores your sign-in. The settings
file is for behavior you want every time.

## Where it lives

Run `wyze config path` to see it.

| Platform | Location |
|---|---|
| macOS, Linux | `$XDG_CONFIG_HOME/wyze-cli/config.json`, or `~/.config/wyze-cli/config.json` |
| Windows | `%APPDATA%\wyze-cli\config.json` |

`WYZE_CLI_CONFIG_FILE` points the CLI at another file. Use it to keep one
file per environment, or to commit a shared file to a team's own repo.

## Precedence

Highest first: command flags, environment variables, the settings file (and the
keychain for the key), defaults.

## Settings

See [examples/config.json](../examples/config.json) for a full file.

| Key | Type | Default | What it does |
|---|---|---|---|
| `baseUrl` | URL | `https://api.wyzecam.com` | The API to call. |
| `account` | string | `default` | Which saved sign-in to use. |
| `readOnly` | boolean | `false` | Refuse every command that changes data. |
| `timeoutMs` | integer, up to 600000 | `30000` | How long to wait for each request. |

The settings file holds only non-secret settings.

Change a setting with a command, so you never edit or copy the file by hand:

```bash
wyze config set readOnly true
wyze config unset readOnly
```

## Validation

`wyze config show` checks the file and prints it. Every command that reads the
file checks it first, and stops with the reason if it is wrong. It stops on an
unknown key too: if `readonly` were ignored as a typo, commands would write when you
meant to block them. `wyze doctor` reports a bad file without stopping.

A missing file is fine. It means no settings.

## Read-only mode

The `--read-only` flag always turns it on. `WYZE_READ_ONLY` beats the settings
file in both directions, so `WYZE_READ_ONLY=0` lets one run write when the file
says `"readOnly": true`.

## Where sign-in is stored

`wyze login` tries the OS keychain first, and reads the `session:<account>` entry under `wyze-cli` back to confirm it
was saved. The entry holds both tokens and their expiry dates. Commands including `doctor --json` reuse the saved
session and refresh it when the access token expires. Commands running together share a refresh or sign-in. If Wyze rejects
the refresh token, the CLI can try one full sign-in. A timeout or temporary error leaves the saved session in place.
If Wyze limits sign-in requests, the CLI waits for the time in `Retry-After` before it allows another attempt.
Use `--verbose` to see whether a command reused, refreshed or requested a session. These messages contain no tokens.

When the keychain is closed, the sign-in goes to `credentials.json` in the same
folder as the settings file. Only you can read that file on macOS and Linux. When that
file already exists and a new sign-in goes to the keychain, the file is updated too, so
sessions that cannot reach the keychain do not keep using the old sign-in.

| Variable | What it does |
|---|---|
| `WYZE_EMAIL`, `WYZE_PASSWORD`, `WYZE_KEY_ID`, `WYZE_API_KEY` | Supply the first sign-in for a named account. Later commands reuse the saved session. Use `wyze login --force` to replace it. |
| `WYZE_CLI_CREDENTIALS_FILE` | Keep the credentials file somewhere else. |
| `WYZE_CLI_CREDENTIAL_STORE` | `file` always uses the file. `memory` keeps the key for one process only. |
