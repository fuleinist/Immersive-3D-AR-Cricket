# Immersive 3D AR Cricket

Webcam-AR cricket batting game. MediaPipe pose tracking watches your swing through the webcam and drives a 3D avatar (React Three Fiber) facing famous scripted deliveries.

A bowler runs in for 1.4 s in front of a white sightscreen. The ball rides his hand and leaves it at the release, so you can time your backlift to his gather. In EASY mode a ring on the pitch shows where the ball will land. The bat is also checked 55 ms ahead of the webcam pose, to make up for camera lag.

At bat contact the ball holds still for a beat, and a harder hit holds it longer. A short trail follows the ball in flight.

## Requirements

- Node.js 20+
- A webcam — the game is unplayable without camera access
- HTTPS (or `localhost`): `getUserMedia` only works in secure contexts

## Develop

```bash
npm install
npm run dev        # http://localhost:3000
```

## Skinned avatar (optional)

Add `?avatar=gltf` to the URL to swap the procedural body for a skinned, Ossos-driven model (`public/models/cricket-player.glb`). The model is generated in code, so there is no third-party asset: `npm run build:avatar-glb` rebuilds it. Without the flag, or if the model fails to load, the procedural body stays.

The skinned body uses two-bone IK to reach the tracked wrists and ankles. Use `?avatar=gltf&ik=off` to compare the analytical pose, which also serves as the fallback if IK fails. Both modes use the same bat tracking. Run `npm run verify:ossos-pose` for the headless comparison and joint-limit checks.

With IK enabled, a downswing blends in an original cover drive, pull, hook or defense from `public/animations/`. The grip height at the velocity threshold selects the stroke. The tracked grip and bat stay in control. Use `?avatar=gltf&shots=off` for IK without shots or idle motion. Run `npm run verify:shot-animation` to check the clips and blending.

For replay, `await StrokeSampler.load(arm)` retargets the four upper-body clips. `sample(stroke, seconds, left)` returns a reusable full pose (clone it to retain a frame). `duration(stroke)` gives the clip length in seconds; `CONTACT_S` marks contact. The grip-side hand’s local +Y points along the authored blade.

### Optional replay, crowd and local skins

Try `?avatar=gltf&coach=on&crowd=on`. Each feature is off by default.

- `coach=on` adds a mint ideal-form batter to Hawk-Eye when replay is enabled and a valid ideal bat exists. The mirrored stroke meets the recorded ideal grip and toe halfway through the 3.5-second replay.
- `crowd=on` draws 96 instanced spectators from the local player mesh and a baked animation texture. Unsupported WebGL devices keep the empty ground.
- `avatar=gltf&skin=player` loads `public/avatars/player.glb`. Supply your own self-contained, full-body Ready Player Me–compatible GLB with Mixamo-style bone names. No hosted creator, external resources or URLs are supported. Missing or incompatible skins fall back to the bundled mesh. Files in `public/` are served publicly and copied into builds; remove private models before sharing a build.

[Local demo](docs/screenshots/issue-11-phase-5/demo.mp4) · [Before](docs/screenshots/issue-11-phase-5/before.png) · [After](docs/screenshots/issue-11-phase-5/after.png). Captured with the standing fake pose and local lighting. Verify with `npm run verify:coaching-replay`, `npm run verify:crowd` and `npm run verify:ready-player-me`.

## AI commentary (optional)

The app runs fully keyless: with no API key it falls back to scripted local commentary and the `@google/genai` SDK is never even loaded (lazy import).

To enable AI commentary/coaching, set `GEMINI_API_KEY` in `.env.local`:

```bash
echo 'GEMINI_API_KEY=your_key_here' > .env.local
```

Note: the key is inlined into the bundle at **build time** via Vite `define`, so changing it requires a rebuild/redeploy. Do not commit `.env.local`.

## Verify

```bash
npm run typecheck
npm run build
npm run preview    # serves dist/ locally
```

There are also headless sanity harnesses for the tracking/smoothing/bat math — see the `verify:*` scripts in `package.json` (`npm run` lists them).

## Deploy (Vercel)

Zero config needed — Vercel auto-detects the Vite preset (`Build Command: vite build`, `Output Directory: dist`, `Install Command: npm ci`). The app is a single-page static site with no client-side routing, so no rewrite rules are required.

1. Import this repo in Vercel (New Project → Import Git Repository).
2. Framework Preset: **Vite** (auto-detected — leave defaults).
3. (Optional) Add Environment Variable `GEMINI_API_KEY` if you want AI commentary; it is baked in at build time, so redeploy after changing it.
4. Deploy.

After deploy: open the URL, allow camera permission when prompted. If permission was previously denied, use the in-game retry button after re-enabling it in the browser's site settings.
