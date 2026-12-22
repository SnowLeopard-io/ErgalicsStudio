# Desktop dependency overrides — rationale & removal conditions

`deploy/windows/package.json` and `deploy/linux/package.json` pin the same
npm `overrides`. They exist to close Dependabot advisories in the
`electron-builder` dependency tree (which still resolves older transitive
versions). This file records **why each pin exists** and **when it can be
removed**, since JSON has no comment syntax.

| Override | Reason | Removal condition |
| --- | --- | --- |
| `minimatch` ≥ 11.0.10 | Closes the minimatch ReDoS / path-matching advisories reachable through `electron-builder` → `glob` → `minimatch`. | Upstream `electron-builder` resolves ≥ 11.0.10 transitively **and** `npm audit` stays clean without the pin. |
| `tar` ≥ 8.1.0 | Closes tar directory-traversal / symlink advisories in the packaging dependency chain. | Upstream resolves ≥ 8.1.0 by itself **and** `npm audit` stays clean. |
| `semver` ≥ 7.8.6 | Closes the semver ReDoS advisory; the resolved tree previously sat on 7.7.4. | Upstream resolves ≥ 7.8.6 by itself **and** `npm audit` stays clean. |
| `glob` ≥ 14.0.6 | Closes the glob command-injection advisory; the resolved tree previously sat on 7.2.3. | Upstream resolves ≥ 14.0.6 by itself **and** `npm audit` stays clean. |

## Compatibility note on `glob` 14

`glob` 14 is a major jump from the previous 7.x and removes some callback
forms. Before pinning, both call sites used by the desktop packaging chain were
verified to still work under the v14 CJS surface:

- `rimraf@2.6.3` callback usage (`glob` via its CJS entry) — OK.
- `asar`'s `createPackageFromStreams` glob expansion — OK.

If a future `electron-builder` upgrade changes either call site, re-run
`npm install && npm audit && npm run dist` in **both** `deploy/windows/` and
`deploy/linux/` before dropping the pin.

## Verification

After any change to these overrides, in each of `deploy/windows/` and
`deploy/linux/`:

```sh
npm install
npm audit          # expect 0 vulnerabilities
npm run dist       # expect a successful unsigned build
```
