# Gesture Lab

A frontend-only camera demo that recognizes hand gestures locally in the browser with MediaPipe Gesture Recognizer.

The demo also includes a baseball-throwing prototype: make a fist near the ball to grab it. The ball stays at the pickup point while small X/Y hand movements steer the landing point inside a circular area three times the emoji's diameter. Each hold begins with a randomized landing point beside the emoji, so line up the trajectory preview before opening your hand to release. Moving your hand farther from the camera lowers its apparent palm width and increases pitch power; the power meter shows the current level. The trajectory uses a consistent downward arc, and vertical aim follows hand movement directly. Hitting the emoji leaves a visible bruise and makes the ball bounce back; after the bounce the ball resets and the emoji moves. Each hit makes the emoji look more injured, with knockout after five hits. Use the Reset game button to clear the bruises and start a new game. Temporary gesture loss does not drop a held ball; a recognized open palm releases it. The 3D lane and target are screen-space overlays, not world-locked AR.

The camera panel also shows a smoothed cue for visible facial expressions (such as a smile or surprised expression). This is not a reliable reading of a player's inner emotion.

## Run locally

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite and allow camera access. Camera APIs require HTTPS or localhost.

The app and its recognition workers are written in TypeScript. Run `npm run typecheck` to check both browser and worker code, or `npm run build` for a production build.

## Code organization

- `src/main.ts` is the browser entry point; `src/app/gesture-app.ts` coordinates the camera, frame loop, and feature modules.
- `src/features/gesture-recognition/` groups the feature's model, service, UI, and worker code. Its `index.ts` is the app-facing API.
- `src/features/gesture-recognition/model/` contains gesture rules, configuration, result mapping, and types.
- `src/features/gesture-recognition/services/` owns camera access and selects the worker or CPU fallback; `ui/` owns DOM feedback and canvas rendering.
- `src/features/gesture-recognition/workers/` contains the worker entry point and MediaPipe runtime.
- `src/styles/app.css` contains the app-wide styles.

The first run downloads the MediaPipe runtime files, gesture model, and Holistic model (about 14 MB). Inference runs on the device; camera frames, face landmarks, and expression cues are not uploaded or saved. The browser may cache downloaded files.

## Gestures and game events

The demo displays open palm, fist, thumbs-up, and victory gestures after a short stability filter. It emits a `gesture:change` browser event with `{ hand, gesture, action, confidence }` detail when a stable gesture is detected; when a gesture clears, `gesture` and `action` are `null`. `GAME_ACTIONS` in `src/features/gesture-recognition/model/gesture-config.ts` maps recognized gestures to game-facing action names; add or change mappings there without coupling the game to MediaPipe.

The hand recognizer and Holistic Landmarker run in separate workers. This isolates their MediaPipe WASM runtimes and keeps slow pose/face inference from blocking hand controls; when the Holistic worker is busy, intermediate frames are skipped. Each task uses a GPU delegate where available and falls back to CPU. Browsers without worker frame support use the hand-only main-thread CPU path.
