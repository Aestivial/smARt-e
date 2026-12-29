# smARt-e (J.A.R.V.I.S. HoloDeck)

Lightweight, zero-install dual-phone WebAR hologram workspace inspired by Iron Man's J.A.R.V.I.S. interface.

Place a secondary phone flat on your table as an illuminated **Base Emitter Pad** (4-corner `ARUCO_MIP_36h12` fiducial frame + live Stark Arc Reactor core), lock onto it from your primary phone's camera, and expand interactive 3D hologram widgets across the entire desk.

## Modes (One App, Hash-Routed)

- **`/#home`** — Launch hub with mode picker, theme preview, and room-code join.
- **`/#base`** — Secondary emitter phone displaying the animated Arc Reactor pad, 4 crisp corner tracking markers, Screen Wake Lock, millimeter calibration (`61 / 68 / 75 mm`), QR pairing code, and live touch controller dock.
- **`/#view`** — Primary AR camera viewer with universal 4-corner ArUco Web Worker tracking + camera-space `DeviceOrientation` fallback, plus native **Android Chrome WebXR (`immersive-ar` Table SLAM)** with glowing placement reticle and `dom-overlay` HUD.
- **`/#sim`** — Desktop 3D tabletop workbench with a live virtual Base Phone slab, 360° `OrbitControls`, simulated walk-away (`ANCHOR LOCKED` ↔ `WORLD EXPANDED`), and full widget inspector.

## Features

- **4 live shader styles:** `J.A.R.V.I.S. Amber / Cyan`, `Arc Reactor Ice Blue`, `Mark LXXXV Crimson`, `Tactical Stealth Emerald`.
- **6 procedural lightweight widgets:** Arc Core Emitter, Tabletop Radar Grid, Chronometer, Live System Telemetry, Floating Note, and 3D Wireframe Blueprint (`torus-knot`, `icosahedron`, `cube`).
- **Dual-phone real-time sync:** Serverless WebRTC DataChannel via `PeerJS` (4-char room code / QR) + instant zero-network `BroadcastChannel` for two-tab local testing, with host-authoritative snapshot sync and strict payload sanitization.
- **Ultra-lightweight footprint:** ~170 KB gzipped initial load (`index` + `three`), with lazy chunks for the vision Web Worker (`js-aruco2`), `peerjs`, and `qrcode`. No heavy post-processing bloom passes or GLTF downloads.

## Local Development & Mobile HTTPS Testing

Mobile browsers require **HTTPS** for camera access, motion sensors, and WebXR. `vite.config.ts` enables `allowedHosts: true` so tunnel URLs work out of the box:

```bash
npm install
npm run dev
```

In a second terminal, create an HTTPS tunnel to port `5173`:

```bash
# Cloudflare Tunnel (no account required)
cloudflared tunnel --url http://localhost:5173

# or ngrok
ngrok http 5173
```

Open the generated `https://...` URL on both Android Chrome phones:
1. Open **`/#base`** on the Base Phone, set brightness to **~60–70%**, calibrate screen width (`mm`) under **Controls**, and hide the drawer.
2. Scan the QR code with the Viewer Phone (opens `/?room=XXXX#view`), allow camera access, and point at the Base Phone.
3. On ARCore-capable Android phones, tap **Table SLAM** and tap the glowing reticle on your table beside the Base Phone to lock world-space tracking.

## Scripts

```bash
npm run dev       # Start Vite dev server
npm run build     # Type-check and build production bundle into dist/
npm run preview   # Serve production build locally
npx tsc --noEmit  # Strict TypeScript check
npx vitest run    # Run unit tests (board bits, pose math, filters, store sanitization)
```

## License

MIT
