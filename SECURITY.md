# Security policy

Report a vulnerability privately through the [GitHub security advisory form](https://github.com/KirkPX/wyze-cli/security/advisories/new).

## Sign-in storage

`wyze login` saves the key, the password digest that Wyze accepts for sign-in, and the session tokens in one `session:<account>` entry under `wyze-cli` in the OS keychain. When the keychain is unavailable, the CLI uses a file that only your account can read. On Windows this relies on the permissions of your user profile.

The CLI reads sign-in values from the environment, from standard input, or from masked terminal prompts. It sends them to Wyze and keeps them out of the settings file, reports and error messages.

Environment credentials stay in the process unless you run `wyze login`. You can clear a saved sign-in with `wyze logout`.
