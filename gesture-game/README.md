# Gesture Lab

A frontend-only camera demo that recognizes hand gestures locally in the browser with MediaPipe Gesture Recognizer.

The demo also includes a first baseball-throwing prototype: make a fist near the ball in the camera overlay to grab it, move your hand to steer the pitch, then open your hand to release it toward the target. Open-palm release is confirmed over two stable frames. The 3D lane and target are screen-space overlays, not world-locked AR. Pose-guided aiming and special pitches are not part of this prototype yet.

## Run locally

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite and allow camera access. Camera APIs require HTTPS or localhost.

The app and its recognition worker are written in TypeScript. Run `npm run typecheck` to check both browser and worker code, or `npm run build` for a production build.

## Code organization

- `src/main.ts` is the browser entry point; `src/app/gesture-app.ts` coordinates the camera, frame loop, and feature modules.
- `src/features/gesture-recognition/` groups the feature's model, service, UI, and worker code. Its `index.ts` is the app-facing API.
- `src/features/gesture-recognition/model/` contains gesture rules, configuration, result mapping, and types.
- `src/features/gesture-recognition/services/` owns camera access and selects the worker or CPU fallback; `ui/` owns DOM feedback and canvas rendering.
- `src/features/gesture-recognition/workers/` contains the worker entry point and MediaPipe runtime.
- `src/styles/app.css` contains the app-wide styles.

The first run downloads the MediaPipe runtime files and gesture model. Inference runs on the device; camera frames are not uploaded or saved. The browser may cache downloaded files.

## Gestures and game events

The demo displays open palm, fist, thumbs-up, and victory gestures after a short stability filter. It emits a `gesture:change` browser event with `{ hand, gesture, action, confidence }` detail when a stable gesture is detected; when a gesture clears, `gesture` and `action` are `null`. `GAME_ACTIONS` in `src/features/gesture-recognition/model/gesture-config.ts` maps recognized gestures to game-facing action names; add or change mappings there without coupling the game to MediaPipe.

The recognizer uses a worker and GPU delegate where available, with a CPU delegate fallback. Browsers without worker frame support use a throttled main-thread CPU path.
