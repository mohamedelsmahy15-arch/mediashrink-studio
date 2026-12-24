# Third-Party Notices — MediaShrink Studio

MediaShrink Studio is © 2026 Mohamed El-Samahy and is distributed under the MIT License (see `LICENSE`).
It bundles the third-party components below. Each remains under its own license.

## FFmpeg / FFprobe (bundled as separate programs: `resources/bin/ffmpeg.exe`, `resources/bin/ffprobe.exe`)

- Build: `9.0.1-essentials_build-www.gyan.dev` (static Windows build by Gyan Doshi, https://www.gyan.dev/ffmpeg/builds/)
- License: **GNU General Public License v3.0** (the build is configured with `--enable-gpl --enable-version3`
  and includes GPL components such as x264, x265 and Xvid). Full text: `GPL-3.0.txt`.
- MediaShrink Studio only launches these executables as separate processes; it does not link to them.
- **Corresponding source code:** FFmpeg source for this release is available at https://ffmpeg.org/download.html
  and the exact build sources/scripts at https://www.gyan.dev/ffmpeg/builds/ (and its GitHub mirror
  https://github.com/GyanD/codexffmpeg/releases). On request, the author will provide a copy of the
  corresponding source for at least three years from the release date — contact via
  https://github.com/mohamedelsmahy15-arch/mediashrink-studio/issues.
- FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

## libvips (via sharp, `@img/sharp-win32-x64`)

- License: **GNU Lesser General Public License v3.0 or later** — full text: `LGPL-3.0.txt`.
- Source: https://github.com/libvips/libvips — prebuilt binaries: https://github.com/lovell/sharp-libvips
- libvips is loaded as an unmodified dynamic library (`libvips-42.dll`) and can be replaced by the user.

## JavaScript / Node components

| Component | Version | License |
|---|---|---|
| Electron (includes Chromium — see `LICENSES.chromium.html` next to the app) | 45.x | MIT |
| sharp | 0.35.5 | Apache-2.0 |
| better-sqlite3 (includes SQLite, public domain) | 13.2.0 | MIT |
| electron-updater | 6.8.x | MIT |
| React / React DOM | 19.x | MIT |
| motion | 12.x | MIT |
| lucide-react | 0.546.0 | ISC |
| yauzl / yazl | 3.x | MIT |
| dotenv | 17.x | BSD-2-Clause |
| Fonts: IBM Plex Sans Arabic, Inter, JetBrains Mono (@fontsource) | 5.3.0 | SIL Open Font License 1.1 |

Each package's full license text ships inside its folder under `node_modules` in the application archive.
