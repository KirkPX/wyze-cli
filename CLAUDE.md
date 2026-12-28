# Agent instructions

Follow [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/cross-platform.md](docs/cross-platform.md).

Project shape:

- `src/index.ts`: CLI entry point, with lazy command imports and the top-level error handler.
- `src/client.ts`: API transport, with timeout, limited retries and redacted errors.
- `src/paths.ts`: the settings folder. `src/settings.ts`: the settings file. `src/config.ts`: the precedence chain.
- `src/auth.ts`: credential stores.
- `src/errors.ts`: typed errors, with secret redaction.
- `src/cli/output.ts`, `src/cli/guardrails.ts`: output format, dry runs, confirmation, read-only.
- `src/cli/ask.ts`: every prompt. `src/cli/parse.ts`: number options. `src/cli/read-file.ts`: files and JSON bodies. `src/cli/client-helpers.ts`: `createClient()`.
- `src/cli/commands/`: one file per command group, imported lazily from `index.ts`.
- `src/login/prompt.ts`: masked terminal prompts and piped input.

## Rules that matter most

- **ESM and `tsup`**, Node 22.18, 24.11 or newer. Do not switch to CommonJS or build with plain `tsc`. It leaves old files in `dist/`.
- **Dependencies are fixed:** `commander`, `zod`, `@napi-rs/keyring`, `picocolors`. Do not add `axios`, `chalk`, `inquirer`, `ora` or `jest`. Use `fetch`, `picocolors`, readline and `vitest`.
- **Build without `--dts`.** TypeScript 7 has no compiler API for `tsup --dts`. A CLI needs no type files.
- **`private: true` stays.** Releases are GitHub-only, and this prevents an accidental npm publish.
- **Secrets** go through `src/auth.ts` and `src/session-store.ts`. Never print a full token. Use `redact()`.
- **Settings** go through `src/settings.ts` and `src/config.ts`. One precedence chain: flags, env, settings file or keychain, default.

## Adding a command

- **Read command:** copy `src/cli/commands/whoami.ts`. Register it in `index.ts` with a lazy `import()`.
- **Command that changes data:** call `assertWritable(opts)`, then `confirmDestructive(msg, opts)` for destructive actions, and report through `printDryRun()`, so output separates changed, would change and nothing changed.
- Number options use `src/cli/parse.ts`. Options that take JSON use `readJsonBody()` in `src/cli/read-file.ts`.
- Update `README.md` and add a test in the same change. Add every new environment variable to `.env.example`.

## Verify before committing

```bash
npm run typecheck && npm test && npm run build && npm run smoke
```

## Wyze access

The developer sign-in and token refresh use separate Wyze endpoints. Keep requests in
the shared HTTP transport and check each reply before you use it. Return only the
fields each command needs. Keep the fields of `doctor --json` stable, because other programs read them.
