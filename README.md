# smARt-e — J.A.R.V.I.S. HoloDeck

[![License: MIT](https://img.shields.io/badge/License-MIT-38e8ff.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.1-3178c6.svg)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-0.188-049ef4.svg)](https://threejs.org/)
[![WebXR](https://img.shields.io/badge/WebXR-immersive--ar-2eff9a.svg)](https://immersiveweb.dev/)
[![Tests](https://img.shields.io/badge/Vitest-20%2F20_passing-2eff9a.svg)](src/core/__tests__/store.test.ts)

A lightweight, zero-install **dual-phone WebAR hologram workspace** built with Vanilla TypeScript, Three.js, and native Android Chrome **WebXR ARCore**.

Place a secondary phone flat on your desk as an illuminated **Base Emitter Pad** and touch controller, anchor the hologram workspace onto your table from your primary Android phone at full hardware camera framerate, and directly **tap, drag, pinch-resize, flick, power-cycle, and style-swap** frosted-glass 3D widgets in real time.

---

## Highlights

- **Single-pass frosted-glass GLSL shaders** — Rounded SDF glass plates with chamfered rim glow, anisotropic horizontal emitter streaks reacting to viewing angle, normal-blended translucent dark-slate backing (crisp numerals even over bright wooden tables), 360° back-face readability, and horizontal filament wipe animations for **boot (`PWR ON`)**, **collapse (`STANDBY`)**, and **page flicks**.
- **Pure Android Chrome WebXR (`immersive-ar`) viewer** — Native hardware camera feed and autofocus with explicit 3-step anchoring (`SCANNING` → `READY TO LOCK` → `LOCKED`), expanding tabletop lock-pulse ring, and `dom-overlay` touch input.
- **Direct spatial widget interaction** — Isolated solid hit volumes (preventing Three.js `Points`/`Line`/`Sprite` thresholds from hijacking taps), WebXR `ArrayCamera`-safe raycasting, shrink-and-pop tap feedback with synthesized Web Audio SFX + haptics, body XZ repositioning, **4-corner drag & two-finger pinch resize in clean `±25%` steps**, and a floating thumb toolbar.
- **Deck ↔ Table choreography** — Switch between an expanded tabletop workspace and a single focused hero card above the emitter pad, controllable by swiping on the Base Phone (`L/R` flicks cards, `Up` deploys to table, `Down` recalls to deck, `Double-tap` toggles power).
- **Serverless real-time dual-phone sync** — Peer-to-peer WebRTC DataChannel via `PeerJS` (room code / QR) plus instant zero-network `BroadcastChannel` for two-tab local testing, with host-authoritative snapshots, per-widget throttled updates, and strict runtime payload sanitization.
- **Zero-asset lightweight footprint** — Procedural shaders, procedural dot-continent Earth globe, GPU-animated waveform lines, and synthesized Web Audio sound effects. **~183 KB gzipped** initial load with lazy chunks for `peerjs` and `qrcode`.

---

## Architecture

```mermaid
flowchart LR
  Base["Base Phone (/#base)\nEmitter Pad + Wake Lock + QR"]
  Sync["Dual-Channel Sync\nPeerJS WebRTC + BroadcastChannel"]
  Store["HoloStore (src/core/store.ts)\nSanitized State + localStorage"]
  Viewer["AR Viewer (/#view)\nWebXR immersive-ar + dom-overlay"]
  Sim["Desktop Workbench (/#sim)\nOrbitControls + Virtual Base Slab"]
  Scene["HoloScene (src/render/holoScene.ts)\nGlass Shaders + 7 Widgets + Raycaster"]

  Base <--> Sync
  Viewer <--> Sync
  Sim <--> Sync
  Base --> Store
  Viewer --> Store
  Sim --> Store
  Store --> Scene
```

### App Modes (Hash-Routed Single Bundle)

| Route | Purpose | Key Features |
|---|---|---|
| `/#home` | Launch Hub | Mode picker, live theme preview chips, room-code join input. |
| `/#view` | Primary AR Viewer | Android Chrome **WebXR `immersive-ar`**, `START AR` → `SCANNING` → `LOCK ANCHOR` → `LOCKED` flow, tap pop-bounce, corner-drag/pinch `±25%` resize, body XZ drag, thumb action bar, slide-out `Menu`. |
| `/#base` | Base Emitter Pad | Animated Stark Arc Reactor + 4 exact `ARUCO_MIP_36h12` corner fiducial markers, Screen Wake Lock (re-acquired on `visibilitychange`), millimeter calibration (`61 / 68 / 75 mm` + slider), QR code pairing, standby dimming, and touch swipe gestures. |
| `/#sim` | Desktop Simulator | Full 3D studio desk with a live animated virtual Base Phone slab, 360° `OrbitControls`, simulated walk-away, `PWR ON`/`STANDBY`, `Deck Mode`/`To Table`, direct drag & corner-resize (`±25%`), and full widget inspector. |

---

## Visual Themes & Procedural Widgets

### 5 Hot-Swappable Shader Styles

| ID | Name | Primary | Secondary | Character |
|---|---|---|---|---|
| `bpad-glass` *(default)* | Holo B-Pad Frosted Glass | `#b8e8ff` | `#f5a524` | Ice-white/slate translucent glass with restrained amber badges |
| `jarvis` | J.A.R.V.I.S. Amber / Cyan | `#38e8ff` | `#ffb020` | Classic Stark cyan & amber command deck |
| `arc-blue` | Arc Reactor Ice Blue | `#4ce0ff` | `#1d7bff` | High-contrast cool blue reactor glow |
| `crimson` | Mark LXXXV Crimson | `#ff5d47` | `#ffbe3b` | Warm tactical red & gold HUD |
| `stealth` | Tactical Stealth Emerald | `#2eff9a` | `#00b8d4` | Low-glare emerald & teal readout |

### 7 Procedural Widgets

- **Arc Core Emitter** (`arc-core`) — Volumetric projection beam, Fresnel plasma core, counter-rotating segmented gyro rings, radial ticks, and rising energy motes.
- **Orbital Globe** (`globe`) — Procedural equirectangular dot-continent Earth texture, Fresnel atmosphere shell, inclined `51.6°` orbital track ring (deterministic simulation, zero network calls), amber equator brackets, and compact tabletop collar pad.
- **Chrono** (`clock`) — `01 // CHRONO` frosted glass sheet with tabular `HH:MM:SS` readout, 1 Hz canvas updates, boot character-decode settle, and a 60 FPS GPU-animated multi-strand sine waveform with live amber scrub cursor.
- **System Telemetry** (`telemetry`) — `02 // TELEMETRY` frosted glass sheet showing tracking state, range, FPS, draw calls, DPR, link status, battery level, and a sweeping circular confidence reticle.
- **Spatial Note** (`note`) — `03 // NOTE` live-synced editable glass card readable from 360° around the desk.
- **3D Wireframe Blueprint** (`blueprint`) — Switchable Fresnel + wireframe `torus-knot`, `icosahedron`, and `cube` schematics.
- **Tabletop Radar Grid** (`radar-grid`) — Sweeping GLSL radar sector, concentric range rings, expanding pulse wave, and corner zone brackets.

---

## Requirements & Browser Support

| Platform / Mode | Support |
|---|---|
| **Android Chrome** (`/#view` AR Viewer) | Supported — requires **HTTPS** and an ARCore-compatible device |
| **Any modern mobile/desktop browser** (`/#base` Base Pad) | Supported (Wake Lock API optional) |
| **Desktop Chrome / Edge / Firefox / Safari** (`/#sim` Simulator) | Supported (WebGL2) |
| **iOS Safari** (`/#view`) | Not supported for WebXR `immersive-ar` (use `/#base` or `/#sim`) |

- **Node.js:** `20.19+` or `22.12+` recommended (required by Vite 8.4 / Vitest 5.1; `npm` may print `EBADENGINE` warnings on older Node 20.x releases).

---

## Quick Start

### 1. Clone & Install

```bash
git clone https://github.com/Aestivial/smARt-e.git
cd smARt-e
npm install
```

> **Windows note:** If `npm ci` reports a missing `@rolldown/binding-win32-x64-msvc` optional native binding from a cross-platform lockfile, run `npm install --no-save @rolldown/binding-win32-x64-msvc@1.6.0` (or remove `node_modules` and `package-lock.json` and run `npm install`).

### 2. Run Locally (Desktop Workbench)

```bash
npm run dev
```

Open:
- **`http://localhost:5173/#sim`** — Inspect the full 3D tabletop, test `PWR ON`/`STANDBY`, `Deck Mode`, widget dragging, and corner-drag `±25%` resizing.
- **`http://localhost:5173/#base`** in a second browser tab — Instant zero-network two-tab sync via `BroadcastChannel`.

### 3. Run on Dual Android Phones (HTTPS Tunnel)

Android Chrome requires **HTTPS** for WebXR, camera access, and Wake Lock. `vite.config.ts` already enables `allowedHosts: true` so tunnel URLs work out of the box.

Install Cloudflare Tunnel (free, no account needed):

```powershell
# Windows (winget)
winget install --id Cloudflare.cloudflared
```

```bash
# macOS (Homebrew)
brew install cloudflared
```

With `npm run dev` running, start a tunnel in a second terminal:

```bash
cloudflared tunnel --url http://localhost:5173
# or: ngrok http 5173
```

Then pair your two Android Chrome phones:
1. **Base Phone (Phone 2):** Open `https://<tunnel-url>/#base`, tap **Controls** to calibrate screen width (`mm`) and view the QR code, then tap **Hide**. Lay it flat on your table (~60–70% brightness).
2. **Viewer Phone (Phone 1):** Scan the QR code (opens `/?room=XXXX#view`).
3. Tap **`START AR`**, slowly move the phone over your table until the viewfinder brackets turn green (**`READY TO LOCK`**), then tap **`LOCK ANCHOR`**.
4. **Interact:**
   - **Tap** any widget for pop-bounce feedback, selection handles, and the bottom thumb bar (`−25% | 1.00× | +25% | ⟲ | ✕`).
   - **Drag a corner handle** or **pinch with two fingers** to resize in crisp `±25%` steps (`0.50×`–`2.00×`).
   - **Drag a widget body** to reposition it smoothly across the tabletop.
   - **Swipe on the Base Phone** (drawer closed): `Left/Right` flicks Deck cards, `Up` deploys to Table, `Down` recalls to Deck, `Double-tap` toggles Power On/Off.

---

## Scripts & Verification

```bash
npm run dev       # Start Vite dev server on port 5173 (allowedHosts: true)
npx tsc --noEmit  # Strict TypeScript type-check
npx vitest run    # Run unit tests (20 tests across store, sync throttle, pose math, ArUco, raycast isolation)
npm run build     # Type-check and build optimized production bundle into dist/
npm run preview   # Serve dist/ locally on port 4173
```

### Latest Production Bundle Breakdown

| Asset | Raw | Gzipped | Loaded |
|---|---:|---:|---|
| `index.html` | `1.89 kB` | `0.88 kB` | Initial |
| `index.css` | `15.86 kB` | `3.80 kB` | Initial |
| `rolldown-runtime.js` | `0.77 kB` | `0.44 kB` | Initial |
| `index.js` | `120.10 kB` | `34.71 kB` | Initial |
| `three.js` | `586.13 kB` | `143.83 kB` | Initial |
| `peerjs.js` | `86.59 kB` | `23.04 kB` | Lazy |
| `qrcode.js` | `23.31 kB` | `8.76 kB` | Lazy |

**Initial JS + CSS load:** **`182.78 KB` gzipped** (zero external 3D assets, textures, or audio files).

---

## Project Structure

```text
src/
├── main.ts                         # Hash router (#home, #base, #view, #sim) & sync wiring
├── core/
│   ├── types.ts                    # Shared state, widget, style, and sync message types
│   ├── store.ts                    # HoloStore reducer, deck helpers, ±25% scale stepper, sanitizers
│   ├── sync.ts                     # BroadcastChannel + lazy PeerJS WebRTC DataChannel (per-ID throttle)
│   ├── soundFx.ts                  # Zero-asset Web Audio synthesizer + safe haptic helper
│   └── __tests__/store.test.ts     # Store, sanitizer, migration, throttle & scale-step tests
├── render/
│   ├── styles.ts                   # 5 style presets + CSS variable binding
│   ├── glowUtils.ts                # Cached radial halo sprite generator
│   ├── holoScene.ts                # Slot spring controller, Deck/Table transitions, ArrayCamera-safe raycaster, corner handles
│   ├── shaders/holoShader.ts       # Single-pass frosted glass, Fresnel, beam cone & radar grid GLSL
│   └── widgets/                    # Arc Core, Orbital Globe, Chrono, Telemetry, Note, Blueprint, Radar Grid
├── tracking/
│   ├── webxrHybridProvider.ts      # Active Android Chrome WebXR immersive-ar ('local' hit-test) provider
│   ├── simulatorProvider.ts        # Desktop virtual anchor provider for #sim
│   ├── boardConfig.ts              # ARUCO_MIP_36h12 corner pad renderer used by #base & #sim
│   ├── arucoEngine.ts / poseMath.ts / oneEuroFilter.ts / fiducialGyroProvider.ts / multiTagWorker.ts
│   └── __tests__/trackingMath.test.ts  # ArUco round-trip, SO(3) pose math, moat clearance & raycast isolation tests
└── ui/
    ├── viewerMode.ts               # Pure WebXR AR viewer + scanner + lock CTA + multi-touch gestures
    ├── baseMode.ts                 # Emitter pad + Wake Lock + QR pairing + swipe deck controller
    ├── simulatorMode.ts            # 3D desktop workbench with OrbitControls & direct manipulation
    ├── controlsHelper.ts           # Shared Deck/Style/Widget HUD templates & event binders
    └── styles.css                  # Responsive glassmorphism HUD styling
```

---

## Security & Known Limitations

- **Public PeerJS signaling & room codes:** Default pairing codes are 4-character unambiguous alphanumeric strings generated via `crypto.getRandomValues` (intended for casual local demos). All incoming sync payloads pass strict runtime validation (`sanitizeSyncMessage`, `sanitizeWidget`, `sanitizeSceneState`), bounding widget counts, string lengths, IDs, coordinates, and scale ranges.
- **No silent auto-lock in WebXR:** Locking requires tapping **`LOCK ANCHOR`** so accidental screen touches cannot misplace the tabletop origin.
- **Orbital Globe telemetry is simulated:** The globe's `51.6°` orbital track runs deterministically on-device with no external API calls.
- **Legacy fiducial tracking modules:** `fiducialGyroProvider.ts`, `arucoEngine.ts`, and `multiTagWorker.ts` remain in `src/tracking/` (with passing math tests) as the foundation for exploring automatic WebXR `camera-access` anchoring onto the Base Phone markers, though `#view` intentionally runs pure WebXR AR only.

---

## Roadmap

- Custom `.glb` 3D model blueprint import (lazy-loaded `GLTFLoader`)
- Live ambient widgets (real `DeviceOrientation` artificial horizon, opt-in mic spectrum analyzer, optional weather readout)
- Saved tabletop layout profiles (`localStorage` + JSON export/import)
- Optional 6-character room codes / PIN gate for shared networks
- WebXR `camera-access` auto-lock spike onto the 4 corner `ARUCO_MIP_36h12` markers
- Optional push-to-talk voice commands

---

## License

Released under the [MIT License](LICENSE) © 2026 Nayan Panda.
