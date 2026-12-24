# Security Policy — MediaShrink Studio

## Reporting a vulnerability
Please open a private report through **GitHub → Security → Report a vulnerability** on this repository
(or, if unavailable, an issue that contains no exploit details). Expect a first reply within a few days.

## How releases are protected
- Official downloads come **only** from this repository's GitHub Releases and the official page:
  https://mohamedelsmahy15-arch.github.io/mediashrink-studio/
- Each release lists SHA256 checksums; the official page reads them from GitHub's asset digests.
- The app checks GitHub Releases for updates. Updates are downloaded **only after the user clicks**.
- Builds are currently **not code-signed**; Windows SmartScreen will warn on first launch.

## What the app does and does not do
- Processes photos/videos locally; never uploads user files.
- Renderer runs with `contextIsolation`, `sandbox`, `nodeIntegration: false`; new windows and navigation are blocked.
- Network use: GitHub update check only.
