# `@proj-airi/stage-ui-three`

Three.js runtime components, stores, composables, and diagnostics used by AIRI stage surfaces.

## What It Does

- Hosts the shared Three scene root used by stage pages.
- Loads, mounts, reuses, and disposes VRM models.
- Exposes a package-local model store for camera, light, environment, and model view state.
- Provides Three-specific hit testing, render-target helpers, and VRM preview generation.
- Exposes a local `trace` submodule for Three/VRM runtime diagnostics.

## Exports

- `ThreeScene`: the main Three-backed stage component.
- `useModelStore`: Pinia store for Three scene and model configuration.
- `@proj-airi/stage-ui-three/trace`: local Eventa trace bus and snapshot helpers.
- `@proj-airi/stage-ui-three/body-motions`: the names of the body motions and the cue search, without Three.js.
- `@proj-airi/stage-ui-three/mirror`: the types of the mirrored pose, without Three.js.
- `@proj-airi/stage-ui-three/composables/vrm`: VRM loading and animation helpers.
- `@proj-airi/stage-ui-three/utils/vrm-preview`: one-off VRM preview rendering.
- `composables/hit-test` and `composables/render-target`: renderer readback helpers.

## VRM Lifecycle

VRM runtime management is explicit in this package.

- `VRMModel.vue` drives load, commit, and cleanup separately instead of relying on component remounts as the primary lifecycle.
- Detached VRM instances are cached through `components/Model/vrm-instance-cache.ts` as `ManagedVrmInstance` values.
- Cache entries are scoped by `scopeKey` and matched by `modelSrc` before reuse.
- Component unmount may stash the current instance for reuse.
- Model switch clears the active instance and any detached cache for the current scope.
- Fresh loads prepare the next VRM off-screen, then commit it into the active scene once ready.

This keeps ordinary remounts and HMR from immediately forcing deep VRM disposal, while still making model switches deterministic.

## Lip-Sync Boundary

`ThreeScene` receives the `AudioContext` and current audio source from its caller. The package does not import the Stage audio store.

The shared driver produces AEIOU weights. The VRM adapter maps these weights to `aa`, `ee`, `ih`, `oh`, and `ou` expressions.

## Body Motion

`VrmBodyMotion` in `composables/vrm/body-motion` moves the body of every VRM model. It needs no animation files.

- It runs after the idle animation of each frame. It writes the normalized bones, so it supports VRM 0.x and VRM 1.0.
- `arm-pose.ts` puts a hand at a position relative to the shoulder with two-bone inverse kinematics.
- `motions.ts` contains the motions, the speech gestures, the thinking poses, and the quiet poses.
- `thinking` plays the thinking poses. `speechActive` and `silentSpeechActive` play a new gesture for each phrase.
- `silentSpeechActive` also moves the mouth, because a reply without a voice gives no audio for lip sync.
- `ThreeScene.playMotion(cue)` plays a motion by its name or by a free text cue, for example `waves her hand`.
- `playMotion(cue, { repeat: 4 })` plays a motion four times back to back. `{ hold: true }` keeps it until another motion or `stopMotion()` ends it. A motion with `holdAt` freezes at that second.

`CursorWatch` lets an idle character watch a cursor that moves. She follows it with her eyes and her head for 15 seconds, and then she rests for 20 to 40 seconds. She points at the cursor, or she hops when it moves very fast. Speech, thought, and other motions end the watch.

`ThreeScene` has a `mirrorPose` prop for the pose of a person in front of a camera. `MirrorFollow` smooths the pose, and an arm that the camera does not see hangs at her side. While she mirrors, she does not watch the cursor or fidget. Her own speech keeps the mouth, and an emotion keeps the face. `@proj-airi/model-driver-mediapipe` makes the pose.

To add a motion, add an entry to `VRM_BODY_MOTIONS`. To let the character choose it, also add it to `vrm-act.ts` in `stage-ui`.

## Fallback Springs

Some converted game models have no spring bones, so their hair, skirt, and straps are stiff. `composables/vrm/fallback-springs.ts` adds springs to the loaded scene of such a model.

It finds the loose parts by bone name. To support another rig, add its names to `PROFILES`. The model file does not change. A model with its own spring bones keeps them.

## Hair

A VRM can contain several hairstyles and hair colors as custom expressions, for example `hairPonytail`, `hairBun`, and `hairCaramel`. `composables/vrm/hair.ts` lists the names.

- `vrmHairShapes` finds the hairstyles of a model. A model without these expressions has no hair settings.
- `applyVrmHair` shows a `VrmHair` on the loaded model. `null` shows the hair of the file.
- `modelStore.hair` holds the choice for each display model. It stores no default, because another window can store the hair and select the model in one step.
- `@proj-airi/stage-ui-three/hair` exports the types and the names without Three.js.

`useCharacterLooksStore` in `stage-ui` keeps the sets. A set is a display model and a `VrmHair` with a name.

## Zoom

The camera orbits the model origin, which is at the chest. When the user zooms in, `resolveZoomLift` moves the camera and its target up together. The top of the hair stays in view, and the closest zoom shows the whole face. When the user zooms out, the view opens down to the feet. The stored camera position does not contain this lift.

`modelStore.showView` shows the `full` body, the `bust`, or the `hair`. It also turns the character to the front and removes her offset.

## Performance

- The frame limit is automatic. The scene draws at most 60 frames each second while the character is calm. It draws at most 90 while she talks, gestures, mirrors, or watches the cursor, and while the camera moves. The user can choose a fixed limit in the model settings.
- `orderModelTriangles` changes the order of the triangles after the load, so the graphics card calculates most points only once. The shape stays the same.
- `skipInvisibleMaterials` skips materials whose color is fully transparent. A model hides its other hairstyles this way.
- `CanvasAlphaMask` answers if the cursor is over the character. It copies the alpha of the drawn frame and does not wait for the graphics card. Do not draw the scene again for a cursor test, because this stops the page for some milliseconds.
- The effect composer does the antialiasing. Keep the antialiasing of the canvas off, because the mask cannot copy such a canvas.

## Scene Lifecycle

`ThreeScene` coordinates two independent async readiness signals before the scene becomes interactive:

- **VRM load**: `VRMModel` emits `sceneBootstrap` (geometry data) then `loaded` once the model is committed into the scene.
- **Controls init**: `OrbitControls` emits `orbitControlsReady` once it has obtained the camera and renderer references.

These two signals are coordinated through a binding transaction tracked in `useModelStore`:

- `scenePhase`: the current phase of the scene — `pending` → `loading` → `binding` → `mounted` (or `error` / `no-model`).
- `sceneTransactionDepth`: incremented at the start of a load or rebind cycle, decremented when binding completes. The scene is considered mid-flight whenever depth > 0.
- `sceneMutationLocked`: computed from `scenePhase` and `sceneTransactionDepth`. True whenever the scene is not yet mounted or a transaction is in progress. Used to gate user interactions like orbit controls.

When either signal arrives, `ThreeScene` calls `completeSceneBinding()`. That function:

1. Sets `scenePhase` to `'binding'` immediately to block premature `mounted` resolution.
2. Applies the pending `SceneBootstrap` payload (camera position, model origin, eye height, etc.) if one exists.
3. Calls `controlsRef.update()` after a `nextTick` so OrbitControls reads the updated camera state.
4. Resolves `scenePhase` to its final value based on current `modelPhase` and `canvasReady`.

Whichever signal arrives second completes the binding. The first signal to arrive finds the other not yet ready and resolves back to `'loading'`.

### Camera Preservation on Model Switch

`SceneBootstrap` carries a `cacheHit` flag. `ThreeScene.applySceneBootstrap` uses the transaction reason to decide how to apply bootstrap data:

- `initial-load` / `unknown`: camera position and target are reset to the model's computed defaults.
- `model-switch`: the user's existing camera offset and look-at angle relative to the previous model origin are preserved and projected onto the new model origin.

### Subtree Watch

`ThreeScene` watches `modelRef` and `controlsRef` with `flush: 'sync'` to detect immediate detach events within the same tick. When `controlsRef` goes null (e.g. TresJS internal remount), `controlsReady` resets and a new binding transaction opens. When `modelRef` goes null, `scenePhase` reverts to `loading` without opening a new transaction, since the next `loadStart` event from `VRMModel` will open one.

## Camera Gestures

When orbit input is enabled, the canvas cancels native `dragstart` events.
This prevents a retained text selection from cancelling the pointer stream during camera rotation.
The listener belongs to the controls component and ends when that component unmounts.
Text selection outside the canvas and incoming drag-over events remain unchanged.

## `trace` Submodule

`@proj-airi/stage-ui-three/trace` provides:

- A local Eventa context for Three/VRM runtime trace events.
- Ref-counted enable/disable controls so hot paths can short-circuit when tracing is off.
- Shared event definitions for:
  - Three render info
  - Three hit-test readback
  - VRM update frame breakdown
  - VRM load start / end / error
  - VRM dispose start / end
- Resource snapshot helpers for renderer memory and VRM scene summaries.

The trace bus is intentionally local to `stage-ui-three`. Desktop apps can bridge it across renderer windows when needed, but the source of truth stays in this package.

## When To Use It

- Use it when a stage surface needs a Three-backed renderer.
- Use `useModelStore` when the page needs to control camera, lighting, model transforms, or renderer-facing state.
- Use `@proj-airi/stage-ui-three/trace` when you need Three/VRM runtime telemetry without routing through Vue parent chains.
- Use `utils/vrm-preview` for isolated preview rendering that should not participate in the main stage lifecycle.

## When Not To Use It

- Do not use it as a global business event bus.
- Do not use the `trace` submodule for Live2D or non-Three runtime telemetry.
- Do not route renderer-to-main control flow through the `trace` submodule; keep control IPC in app-level contracts.
- Do not use the VRM instance cache as a general shared asset cache across apps or windows.
