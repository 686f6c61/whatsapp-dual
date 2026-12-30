# Release signing key

`release-signing.asc` is the ASCII-armored **public** key used to verify the
GPG signature (`SHA256SUMS.txt.asc`) published with every GitHub release.

- Fingerprint: `E7BD 1DBE 6CC2 D6FC F3A0 E2D5 5BC8 A766 FE68 874F`
- UID: `WhatsApp Dual Release Signing <686f6c61@users.noreply.github.com>`
- Algorithm: Ed25519 (signing only), created 2026-12-30

The matching private key is stored only as the `RELEASE_SIGNING_KEY`
repository secret in GitHub Actions and is never committed to the
repository.

The key was generated on 2026-12-30 for the v1.8.0 release and rotated in
`RELEASE_SIGNING_KEY`. Because the updater verifies `SHA256SUMS.txt.asc`
against this key, keep the private key (exported) in a password manager:
if it is ever lost, a new key must be generated, committed here and
released so existing installs accept the new signature chain.

## How the chain works

1. The release workflow builds the `.deb` and `.AppImage` artifacts.
2. It generates `SHA256SUMS.txt` from those artifacts.
3. It signs `SHA256SUMS.txt` into `SHA256SUMS.txt.asc` with the release key.
4. `whatsapp-dual` downloads the `.deb`, verifies the SHA512 from
   `latest-linux.yml` **and** the SHA256 from `SHA256SUMS.txt`, and checks
   that `SHA256SUMS.txt.asc` is a valid signature made by this key.

Replacing this key without updating the workflow secret would make the
in-app update check fail closed (refuse the update), which is the intended
behaviour.

## Rotating the key

1. Export the new public key to `assets/keys/release-signing.asc`.
2. Update the `RELEASE_SIGNING_KEY` secret and the `gpg` fingerprint used by
   `.github/workflows/release.yml`.
3. Release a new version so the bundled public key matches the workflow.
