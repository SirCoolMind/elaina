# @proj-airi/model-driver-mediapipe

Single-person motion capture workshop package.

**Goal**

Provide a minimal closed loop that stage-web can consume:

`camera frame` → `MediaPipe Tasks Vision` → `PerceptionState` → `canvas overlay`

**Where to try it**

- Devtools page: `apps/stage-web/src/pages/devtools/model-driver-mediapipe.vue`
- Menu entry: Settings → System → Developer → “MediaPipe Workshop”
- The desktop app: the switch "Mirror me (webcam)" in the menu of the controls island

**Mirror a person**

`createMirrorTracker()` from `@proj-airi/model-driver-mediapipe/mirror` turns the detections of one person into a `MirrorPose`.
`ThreeScene` of `@proj-airi/stage-ui-three` takes this pose with its `mirrorPose` prop.

- `track(partial, nowMs, aspect)` gives `undefined` when nobody is in front of the camera. `aspect` is the width of the picture for a height of 1.
- The first poses of the face define what straight ahead is, because a camera is seldom at the height of the eyes.
- The left arm of the character has the pose of the right arm of the person.
- The place of a hand comes from the hand model. The body model guesses a wrist, so it is only the second choice.
- The size of a hand in the picture gives its distance to the camera. This distance is an estimate.
- An elbow below the picture hangs down. The arm still follows the hand.
- A One Euro filter in `smoother.ts` removes shaking. A fast hand goes a little ahead, which hides the time of the detection.
- The legs do not move, because a webcam seldom sees them.

`createWorkerMocapBackend()` runs the models in a module worker, so the page keeps its frame rate.
It uses the graphics card, and it uses the processor when the graphics card fails. Call `dispose()` to stop it.
One worker runs its models one after another. For fast hands, use one engine with its own worker for the hands and a second one for the pose and the face.
The models and the WASM files are part of the build. No picture leaves the device.

**Key files**

- `packages/model-driver-mediapipe/src/types.ts`: middle-layer contract (`PerceptionState`)
- `packages/model-driver-mediapipe/src/engine.ts`: scheduler + dropped-frame policy + state merge
- `packages/model-driver-mediapipe/src/backends/mediapipe.ts`: `@mediapipe/tasks-vision` integration
- `packages/model-driver-mediapipe/src/worker/`: the backend in a worker
- `packages/model-driver-mediapipe/src/mirror/`: from detections to the pose of the character
- `packages/model-driver-mediapipe/src/utils/overlay.ts`: canvas overlay renderer

**Backend assumptions**

- Single person (`maxPeople: 1`)
- Running mode: `VIDEO`
- Landmarks are normalized (`x`/`y` in `[0..1]`) and drawn onto the overlay canvas

**Docs**

Keep upstream docs/snippets in `packages/model-driver-mediapipe/references/`.

The minimal API surface this package uses is summarized in:

- `packages/model-driver-mediapipe/references/tasks-vision-api.md`
