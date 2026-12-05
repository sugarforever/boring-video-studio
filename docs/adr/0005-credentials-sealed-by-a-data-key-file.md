---
status: accepted
---

# Credentials are sealed by a data key kept in a file beside the database

Every Credential (API keys, sign-in tokens such as a ChatGPT subscription, MCP
server environments) is stored in the app database sealed with AES-256-GCM, each
bound to the slot it is kept for. The data key is read from
`BORING_VIDEO_SECRET_KEY` when set; otherwise from a `secret-key` file in the
data directory, created once with mode 0600 and exclusive create so concurrent
starts agree on one key. This is the approach of bb (get-bb/bb), the
open-source pi app shaped like ours: an Electron shell around a separate Node
server that also runs without Electron.

The same code runs the desktop app, `pnpm dev` and tests, so Settings saves
Credentials and sign-in works in every mode, with no Keychain prompt. When a
Provider has no saved Credential, the backend reads the Provider's conventional
environment variable (the names pi-ai already uses, such as `MINIMAX_API_KEY`);
a saved Credential wins.

pi-ai is unaffected: it reads and writes Credentials, including sign-in token
refreshes, only through the `CredentialStore` the app injects, which seals on
write and opens on read.

## Considered options

- **Data key in a 0600 file (chosen).** Least code, one path in every mode,
  nothing to prompt or fail. Protects a database that leaves the machine on its
  own; not a data directory copied whole.
- **Data key in the login Keychain through `/usr/bin/security`** (the
  go-keyring and GitHub CLI approach). Also survives a copied data directory or
  backup, but adds a subprocess, a locked-keychain failure to surface, and no pi
  app does it.
- **Electron `safeStorage`.** What Cherry Studio and VidBee use, with signed
  builds and pi inside the Electron process. Our backend is a separate Node
  process, `pnpm dev` has no Electron, and our unsigned builds would prompt for
  the Keychain after every update.
- **Plaintext** (pi's `auth.json`, LinguaGacha). What the app did before.
  Nothing is migrated: there were no users yet.

## Consequences

- Deleting or losing the `secret-key` file loses every saved Credential; the
  user signs in again. It must not be committed, synced or shared with the
  database.
- Once builds are signed with a Developer ID, the desktop app can wrap this data
  key with `safeStorage` (or move it into the Keychain) by re-sealing the key
  alone, without asking anyone to sign in again.
