# MediaShrink Studio — Third-Party Notices & Licenses (Draft)

This document contains third-party software notices and license terms for components utilized by MediaShrink Studio.

---

## 1. Sharp (Image Processing Pipeline)

- **Component:** `sharp`
- **Version:** `0.35.5`
- **License:** Apache License, Version 2.0
- **Copyright:** Copyright (c) 2013 Lovell Fuller and contributors.
- **Source Code:** https://github.com/lovell/sharp

Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License. You may obtain a copy of the License at:
http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.

---

## 2. libvips & Associated Dynamic Libraries (Prebuilt Windows x64)

- **Component:** `@img/sharp-win32-x64` (including `libvips-42.dll`, `libvips-cpp-8.18.7.dll`, `sharp-win32-x64-0.35.5.node`)
- **Version:** `0.35.5` (libvips `8.18.7`)
- **Primary License:** GNU Lesser General Public License, version 3 or later (LGPL-3.0-or-later)
- **Copyright:** Copyright (c) 1990-2026 The libvips Open Source Community
- **Source Code & Prebuilds:** https://github.com/libvips/libvips and https://github.com/lovell/sharp-libvips

### LGPL-3.0 Dynamic Linking & Replacement Rights:
`libvips` and its associated components are dynamically linked via separate `.dll` and `.node` files located in the application's runtime directory (`node_modules/@img/sharp-win32-x64/lib/` or `app.asar.unpacked`). Under Section 4 of LGPL-3.0, users have the right to modify or replace `libvips-42.dll` with a compatible custom version. Source code for libvips can be obtained directly from https://github.com/libvips/libvips.

---

## 3. Subcomponents Bundled with libvips (Windows x64 Build)

As verified in `@img/sharp-win32-x64/versions.json` and `README.md`, `libvips-42.dll` incorporates or dynamically links the following third-party libraries:

| Library | Version | License | Copyright / Notice Link |
|---|---|---|---|
| **aom** | `3.15.1` | BSD 2-Clause + AOM Patent License 1.0 | Alliance for Open Media (https://aomedia.org/license/) |
| **archive (libarchive)** | `3.8.9` | BSD 2-Clause | Tim Kientzle and contributors |
| **cairo** | `1.18.6` | MPL 1.1 / LGPLv3 | Keith Packard, Carl Worth, and contributors |
| **cgif** | `0.5.4` | MIT | Daniel Vogelbacher |
| **exif (libexif)** | `0.6.26` | LGPLv3 | Lutz Müller and contributors |
| **expat** | `2.8.5` | MIT | James Clark, Thai Open Source Software Center Ltd |
| **ffi (libffi)** | `3.8.0` | MIT | Anthony Green, Red Hat, Inc. and contributors |
| **fontconfig** | `2.18.3` | fontconfig License (BSD-like) | Keith Packard and HP |
| **freetype** | `2.14.3` | FreeType License (FTL / BSD-like) | David Turner, Robert Wilhelm, and Werner Lemberg |
| **fribidi** | `1.0.17` | LGPLv3 | Behdad Esfahbod, Dov Grobgeld |
| **glib** | `2.90.0` | LGPLv3 | Peter Mattis, Spencer Kimball, Josh MacDonald |
| **harfbuzz** | `14.5.0` | MIT | Behdad Esfahbod and Google, Inc. |
| **heif (libheif)** | `1.23.5` | LGPLv3 | Dirk Farin, struktur AG (AVIF / HEIF decoding) |
| **highway** | `1.4.0` | BSD 3-Clause | Google LLC |
| **imagequant (libimagequant)** | `2.4.1` | BSD 2-Clause | Kornel Lesiński, Lovell Fuller |
| **lcms (Little CMS)** | `2.19.1` | MIT | Marti Maria Saguer |
| **mozjpeg** | `0826579` | zlib / IJG / BSD 3-Clause | Mozilla Corporation, Independent JPEG Group |
| **pango** | `1.58.2` | LGPLv3 | Red Hat Software and contributors |
| **pixman** | `0.46.4` | MIT | Red Hat, Inc. and contributors |
| **png (libpng)** | `1.6.58` | libpng License | Glenn Randers-Pehrson and contributors |
| **proxy-libintl** | `0.5` | LGPLv3 | GNOME Community |
| **rsvg (librsvg)** | `2.63.2` | LGPLv3 | Raph Levien and GNOME contributors |
| **tiff (libtiff)** | `4.7.2` | libtiff License (BSD-like) | Sam Leffler and Silicon Graphics, Inc. |
| **uhdr (libultrahdr)** | `2.0.2` | MIT | Google LLC |
| **vips (libvips)** | `8.18.7` | LGPLv3 | National Gallery and contributors |
| **webp (libwebp)** | `1.6.0` | BSD 3-Clause | Google Inc. |
| **xml2 (libxml2)** | `2.15.4` | MIT | Daniel Veillard |
| **zlib-ng** | `2.3.3` | zlib License | Hans Kristian Rosbach and contributors |

---

## 4. Other Runtime Dependencies

- **better-sqlite3 (`13.2.0`):** MIT License. Copyright (c) Joshua Wise. Embedded SQLite is in the Public Domain.
- **@img/colour (`1.0.0`):** MIT License. Copyright (c) Heather Arthur, Josh Junon.

---

## 5. ZIP Streaming Engine (S-05)

- **Component:** `yauzl`
  - **Version:** `3.4.0`
  - **License:** MIT License
  - **Copyright:** Copyright (c) 2014-2026 Josh Wolfe <thejoshwolfe@gmail.com>
  - **Source Code:** https://github.com/thejoshwolfe/yauzl
  - **Transitive Dependencies:** `pend` (`1.2.0`, MIT License, Copyright (c) 2014 Andrew Kelley).

- **Component:** `yazl`
  - **Version:** `3.3.1`
  - **License:** MIT License
  - **Copyright:** Copyright (c) 2014-2026 Josh Wolfe <thejoshwolfe@gmail.com>
  - **Source Code:** https://github.com/thejoshwolfe/yazl
  - **Transitive Dependencies:** `buffer-crc32` (`1.0.0`, MIT License, Copyright (c) 2013 Brian J. Brennan).

- **Type Definitions:**
  - `@types/yauzl` (`3.4.0`): MIT License (DefinitelyTyped contributors).
  - `@types/yazl` (`3.3.1`): MIT License (DefinitelyTyped contributors).
