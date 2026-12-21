# Gesture Lab

A frontend-only camera demo that recognizes hand gestures locally in the browser with MediaPipe Gesture Recognizer.

## Run locally

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite and allow camera access. Camera APIs require HTTPS or localhost.

The first run downloads the MediaPipe runtime files and gesture model. Inference runs on the device; camera frames are not uploaded or saved. The browser may cache downloaded files.

## Gestures and game events

The demo displays open palm, fist, thumbs-up, and victory gestures after a short stability filter. It emits a `gesture:change` browser event with `{ gesture, action, confidence }` detail when the stable gesture changes. `GAME_ACTIONS` in `src/main.js` maps recognized gestures to game-facing action names; add or change mappings there without coupling the game to MediaPipe.

The recognizer uses a worker and GPU delegate where available, with a CPU delegate fallback. Browsers without worker frame support use a throttled main-thread CPU path.
