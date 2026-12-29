# Custom Yui Character Asset (VRoid Studio `.vrm` / `.glb`)

By default, **smARt-e** renders an animated procedural SAO Navigation Pixie placeholder orbiting the central Cardinal Orb with zero external asset downloads.

To swap in your own **VRoid Studio** Yui character:

1. In **VRoid Studio**, click **Export → Export as VRM** (`.vrm` — both **VRM 0.x** and **VRM 1.0** are supported!).
   - Keep polygon count light (mobile WebAR friendly: `< 30K` tris, `1024×1024` textures, file size under `45 MB`).
2. Open **smARt-e** (`#view` or `#sim`) → **Settings → Scene → Yui Character (.vrm / .glb)** → **Load VRoid `.vrm` / `.glb`**.
   - On Desktop `#sim`, you can also drag and drop your `.vrm` or `.glb` file directly onto the 3D workbench.
3. The app automatically:
   - Centers and scales the character to fairy size (`~9.8 cm`) orbiting the central Orb.
   - Detects VRM 0.x (`-Z` forward) vs VRM 1.0 (`+Z` forward) orientation.
   - Relaxes default VRoid T-pose upper arms gently if no animation clip is embedded.
   - Persists your model locally in **IndexedDB** so it reloads automatically across sessions with zero server uploads.
   - Click **Reset** in **Scene** settings anytime to return to the placeholder pixie.
