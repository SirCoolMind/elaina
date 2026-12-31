# Stage Tamagotchi

The Electron desktop app runs AIRI characters, chat, voice, and desktop tools.
Shared character behavior belongs in `packages/stage-ui`. Use `stage-web` for browser-only features.

## Development

From the repository root, run `pnpm install`, then `pnpm dev:tamagotchi`.
Run `pnpm -F @proj-airi/stage-tamagotchi build` to build the app.

The root install builds shared packages and the desktop dependency graph, including the Terminal MCP service.
If you install with `--ignore-scripts`, run `pnpm build:packages` before typecheck, development, or build.
This generates the MCP package entry point and declarations. Do not copy `dist` from another worktree.

Responses SDK extensions come from the versioned patch in [`patches/README.md`](../../patches/README.md).
A fresh install applies it through `patchedDependencies`. Do not restore dependency files from another worktree.
If an installation has unexpected dependency bytes, preserve the evidence and reproduce with an isolated store and virtual store.
For example, run `pnpm install --frozen-lockfile --store-dir <empty-store> --virtual-store-dir <empty-virtual-store>`.
The root lint command runs Oxlint and ESLint. Their rule handoff is explicit, including with an external virtual store.

Desktop builds download model artifacts. They need network access and space for downloads, unpacked assets, and output.
Keep download caches and generated assets separate from frozen experiment evidence.

## Name

This fork is named Elaina. It is based on [Project AIRI](https://github.com/moeru-ai/airi), which has the MIT license.
Windows, menus, texts, and the built-in character use the name Elaina. Package names, IDs, and the data folder keep `airi`, so the data of the user stays.
Texts about the cloud service, the accounts, and the source code of the original project keep the name AIRI.

## Chat brain

The default chat provider is the official Google Antigravity CLI (`agy.exe`) of the user. The main process starts it with an argument array.
It never reads tokens or cookies, and it calls no private endpoint. The code is in `src/main/services/airi/agy`.

- **Settings → Providers → Antigravity CLI** shows the sign-in status. **Sign in** opens a PowerShell window with `agy login`.
- Each chat that works has its own CLI process, so sub-chats run at the same time. The words stream to the chat and the voice.
  The two newest idle processes stay open. Another model or 15 minutes without a message ends one. The next message starts a new process.
- Each chat continues one CLI conversation. A new process uses `--resume`. An edited message starts a new conversation with the full history.
- `%LOCALAPPDATA%\airi\assistant_history.json` keeps the conversation IDs. The app writes it only after a reply or a deletion.
- The CLI receives the tools of AIRI through its MCP support, from a server on `127.0.0.1` with a new secret address for each process.
  The built-in tools of the CLI, such as files and commands, stay off. The chat runs each call, so approvals and cards work as with other providers.
- Tools that draw cards or write recipes stay out of a CLI turn, because each call takes the CLI some seconds.

To use LM Studio, start its server with CORS on: `lms server start --cors`. While the server runs, every website in a browser can also reach it.
Load the model with a context of at least 32,768 tokens. The character and its tools need about 20,000 tokens.
Then select LM Studio in **Settings → Modules → Consciousness**.

## Laptop assistant

The character can answer questions about the laptop with tools. The tools work with each chat provider that supports tools.
The contracts are in `src/shared/eventa/laptop.ts` and the code is in `src/main/services/airi/laptop`.

| Ask about | Source |
| --- | --- |
| Storage, memory, processor, graphics card, open apps, folder sizes | Windows |
| Disk writes for each app and day | The database of Vitals, read-only |
| Projects, workers, and containers in WSL | The `devbox` and `docker` commands that WSL Launch Manager uses |
| Saved servers, and which of them answer | The list of SSH Manager, without passwords, key files, and notes |
| The screen, the window in front, or one app | One picture of the display with the mouse, or of one window |
| Exact text and numbers on the screen | Tesseract, through `src/main/services/airi/laptop/read-text.ts` |
| Text files and folders | Windows and WSL, through `src/main/services/airi/laptop/files.ts` |
| Websites: text, controls, audio, and video | The Brave browser of Elaina, or a tab that the user shares |
| The microphone: off, on, or its state | The microphone switch of the dock |
| Tasks, notes, and reminders | The planner of AIRI |
| Usage of each day: tokens, costs, memory | `usage-days.json` in the user data folder |
| Elaina as an app: parts, settings, version, last changes | `src/main/services/airi/laptop/self.ts` and Git |

- To turn a project or a container on or off, AIRI asks in a window each time. Before the first picture of the screen, it asks one time for each start.
  To allow it always, select **Always allow** in that window or in **Settings → System → Permissions**. There you can also turn it off.
- Elaina can read text files up to 10 MB, list folders, move, rename, copy, and delete files, and create folders.
  AIRI asks in a window before it replaces or deletes a file, and the old file goes to the Recycle Bin.
  It also asks before it opens or changes a file that looks private, for example a key, a password list, or a file in `AppData`.
  It never changes Windows or program folders, and it refuses network paths.
- A question never starts a WSL system that is off. AIRI then uses the saved project list.
- For the window in front, Elaina skips her own windows. She can take a picture of a window that other windows cover, but not of a minimized one.
- Elaina takes a picture of the screen only when the user asks. No timer takes pictures.
- The reply shows a picture of the screen, or of a web page that Elaina opened or read. One turn shows one picture of a page.
  The local chat history keeps the pictures until you delete the message or the chat. The chat provider does not get the picture of a web page.
- With a model in **Settings → Modules → Vision**, only that model gets the picture, and the chat provider gets its description.
  A vision model in LM Studio keeps the picture on the computer. Without a vision model, the chat provider gets the picture.
- To read exact text, Elaina uses [Tesseract](https://github.com/tesseract-ocr/tesseract) on this computer and not the vision model.
  It needs no graphics card. Install it with `winget install UB-Mannheim.TesseractOCR`. Languages that SnipOCR added also work.
  The chat provider gets the copied text. Elaina hides text that looks like a key or a password, but she can miss some.
  Tesseract reads each picture in two sizes. A number that differs between them gets the mark `(?)`.
- The other results go to the selected chat provider. The local chat history also keeps them.
- Elaina cannot change her own code. She writes an update request to `.temp/update-requests` and copies it to the clipboard.
  The user then pastes it to a coding agent. Update the text in `self.ts` when a part of the app changes.
- Elaina opens each app of the Start menu when you ask, for example "open Opera GX". She opens it without a file or an option.
  Programs that remove or repair another app are not in her list. When several apps have the name, she asks or uses an exact name.
- AIRI cannot run a command on a saved server.
- To open the planner, ask the character or select **Open Tasks and Reminders...** in the tray menu.
- The character speaks a reminder and Windows shows a notification. AIRI must run at that time. A missed reminder comes at the next start.

### The browser of Elaina

Elaina uses Brave as her own browser. Ask her to open a website or to search the web. If Brave is not installed, she says so.

- The app starts Brave with the profile `own-browser/profile` in the user data folder. This profile has none of the sign-ins, history, and tabs of the user.
- The app writes its extension to `own-browser/extension` and loads it at each start. The user installs nothing.
- AIRI asks before Elaina opens a new website by its address. The answer counts until the app closes, or for always and every website. A web search does not ask.
  She can also follow a link from a page without a question.
- Local pages of WSL projects also open in this browser. Without Brave, they open in the default browser of Windows.
- To erase this browser, close it and delete the folder `own-browser`.

### Let Elaina use another browser

Elaina can use the tabs of Opera, Chrome, Edge, or another Chromium browser. She opens, reads, switches, and closes tabs, clicks, types, and saves audio and video.

1. Open the extensions page of the browser, for example `opera://extensions` or `chrome://extensions`.
2. Turn on **Developer mode**, select **Load unpacked**, and choose the folder `apps/stage-tamagotchi/browser-extension`.
3. Click the Elaina button in the toolbar, and allow all websites. The browser asks one time. The button shows `ON`. Click it again to stop.

- For a page that needs your account, Elaina uses this browser without a reminder, for example for the daily reward of a game.
  When she opens the browser for you, she waits up to 40 seconds for its extension. With several connected browsers, she uses the one that she opened.
- If you refuse all websites, the click shares only the tab in front. That access ends when the tab goes to another website.
- An orange border shows the page that Elaina reads or uses. It ends 8 seconds after her last step. The pictures that she takes do not have it.
- AIRI asks before the first click or text on a website. Choose **Always allow every website** to stop these questions, also in her own browser.
  Settings > System > Permissions has the same switch.
- AIRI always asks before a control that can send, pay, or delete, before a control without a clear label, and before a download.
  The label of a control decides this, and a website can write a wrong label.
- With this access, Elaina can read each open website, also one with your sign-in. The text goes to the chat provider.
- The extension connects only to `127.0.0.1:6148`. The app accepts only the ID of this extension, which the `key` in the manifest sets.
- Elaina also finds controls that a website builds from plain elements, if they show the hand cursor. She does not see a control without that sign.
- The picture of a page shows only the visible part. In your browser, that tab must be in front. After an update of the extension, reload it on the extensions page.
- Elaina cannot fill a field for a password, a card, a code, or a file.
- Some websites check for a human, for example with a CAPTCHA. Elaina does not pass such a check. She uses another website and tells the user.
- The chat provider gets the text of a page. It does not get the part of an address after the path, because that part can hold a sign-in token.
- A live or protected stream has no file, so Elaina cannot save it. Frames of other websites inside a page are not visible to her.

## Usage and costs

Settings > System > Usage and costs shows what Elaina used on each day. The code is in `src/main/services/airi/usage`.

- The app counts the requests, tokens, and spoken characters of each model. It samples its memory one time each minute.
- The data stays in `usage-days.json` in the user data folder. The app keeps 400 days and sends nothing.
- The app has no price list. The user enters the prices, and a model without a price shows no cost. Local models are free.
- A test copy of the app has its own data folder in `APP_USER_DATA_PATH`. It writes its requests to `.elaina/usage-tests.jsonl` in your home folder. The overview shows them as tests.
- An answer that the user stops counts as a request without tokens, because the provider reports the tokens at the end.

## Voice

The default voice is Kokoro. It runs on the graphics card of the computer, and no text leaves the computer.
The first start downloads the model from Hugging Face one time, about 330 MB. The voice starts after the download.
To select another voice or None, open **Settings → Modules → Speech**.

Pocket TTS speaks English on the processor and uses no graphics memory. It needs about 830 MB of memory and no network connection.
The app starts the program for the first sentence and ends it after 15 minutes without speech. The app does not download it.
To install it, make the folder `.elaina/pocket-tts` in your user folder and add these files:

1. `pocket-tts.exe` from the [releases of Pocket TTS](https://github.com/kyutai-labs/pocket-tts/releases).
2. `model.safetensors` and `tokenizer.json` of the English model from [Hugging Face](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning).
3. `config.yaml`. Copy `pocket_tts/config/english.yaml` of the Pocket TTS repository. Replace the weight and tokenizer paths with the full paths of the files in step 2.
4. `voices/<name>.safetensors` for each voice, from the `embeddings` folder of the English model.

The code and the model have their own licenses. The voice Azelma comes from the [VCTK dataset](https://datashare.ed.ac.uk/handle/10283/3443), CC BY 4.0.

Whisper often guesses the wrong language for a short sentence. For the OpenAI Compatible provider, open **Settings → Modules → Hearing** and name the languages you speak.
When Whisper finds another language, the app sends the recording again with the most probable of your languages. One name turns the detection off.
An example sentence that mixes your languages keeps mixed speech from becoming a translation. It makes plain sentences less accurate, so it is empty by default.

ElevenLabs can speak and can listen. Each task has its own entry in **Settings → Providers**, and each entry needs the API key of the user.
The key stays in the app settings. The app sends it only to `api.elevenlabs.io`, together with the text or the recording.
A key with limited access needs `text_to_speech` to speak and `speech_to_text` to listen.
Without `voices_read`, the voice list shows only the standard voices of ElevenLabs.
Then select ElevenLabs in **Settings → Modules → Speech** or **Settings → Modules → Hearing**.

## Mirror the webcam

Elaina can copy the person in front of the webcam: head, eyes, mouth, smile, surprise, shoulders, arms, and hands.

1. Open the menu of the controls island, and turn on "Mirror me (webcam)".
2. Look straight ahead for the first second. She takes this direction as the front.
3. To stop, press the camera button in the controls island.

- The switch is off after each start of the app, so the camera never turns on by itself.
- The camera is on only while a VRM character is in view. It stops when you hide the character.
- The pictures stay on this computer. The app does not store or send them, and the brain does not see them.
- Only the main window can use the camera. Other windows and web pages cannot.
- When nobody is in front of the camera, she moves by herself again.
- She does not copy the legs.
- She follows a hand best when all of it is in the picture. The place of a hand and the shape of the fingers are estimates.
- A game that uses the same graphics card makes the detection slower, so she follows later.

## Hide the character

To use the chat and the voice without a character, turn off **Show character** in the menu of the Controls Island.
The app then draws no model and frees its graphics memory. The window passes clicks to the app below, and the Controls Island stays in view.
The choice stays on this device. The character keeps its model.

## Network

This fork sends no analytics and no error reports. The upstream updater is off, because an upstream update replaces the fork.
The app has no AIRI account and does not contact the AIRI Cloud.

## Global Push to Talk

Each chat window reports the session that its composer shows. A fullscreen panel withdraws its session when another surface covers it.
On key down, the main process sends the most recently shown or changed visible chat session to the voice host.
Hidden, minimized, and closed windows do not count. When no chat shows, Stage uses its local session.
A session switch during the hold leaves the recording with the original session.

## Local model files

Sherpaw downloads remote model files into the app user data directory. The main
process serves installed files to the renderer through `airi-model`. The desktop
release bundles X-ASR through `airi-sherpaw`. Sherpaw settings control
remote downloads. The Resource Status Island shows transfer progress and errors.

## Host approval

The Desktop Host uses `ask`, `auto`, or `full` on each lane.
Ask confirms every action, except a narrow read-only command without path arguments, which runs without a dialog.
Each action in Ask shows an approval card under its tool call in the reply.
When that place is out of view, for example after the reader scrolled away, the card shows above the composer.
When no chat window has focus, a system notification opens the chat at that card.
Main sends each action to each chat window, and takes the decision only over IPC from a chat window.
The card stays out of the shared approval channel of the windows, because any page of the app origin can use it.
Auto stands in for the user until the grant expires, then the lane returns to Ask.
Full grants session-scoped execution for that lane.
A turn that a recipe card started uses Ask, unless the owner let the cards of that recipe keep the mode of the session on that lane.
The owner sets this on the edit page of the recipe, for each lane.
A card starts a turn with a report, or with a message that it sends when the owner presses it.
An approved change of the code of the recipe turns that off.
Full and Auto stand for the owner. A card can report on a timer, and its code writes the text of both.
The Auto review does not count a message that a card sent as text of the owner.
Before Auto or Full applies, the chat menu shows a note of what the mode allows.
The note carries a token. The grant with that token keeps the workspace or the app that the note names.
With Remember on, the menu skips the note of that mode on this device. Settings > MCP shows the notes again.
Terminal and Computer Use are separate lanes.
These three modes do not change the MCP service settings `actions`, `all`, and `never`.
Those settings are in `services/computer-use-mcp/README.md`.

Chat request correlation identifies the application request.
It is not permission.
Electron reads the source window from the IPC sender, not from the model payload.
The Host copies the arguments when it creates a pending action.
It consumes that approval once, before execution.
Cancellation invalidates waiting approvals for the same source, session, and turn.
A committed operation keeps its actual result.
Cancellation does not report that the operation never ran.

For `computer_act`, Stage matches the Host receipt to the completed reply.
Main checks the execution IDs and sends the receipt to other open chat windows over Eventa.
Stage waits for Main to confirm the same delivery before it shows the receipt.
A chat window retains the receipt across synchronized copies of the same reply.
A change to the reply, the next request in that session, or a Stage reload revokes it.
The transcript retains the tool result. A reopened reply asks the owner to check the app before another action.
Delivery alone cannot confirm the task result. Desktop tools need a new call because a rerun replaces the original evidence.
Chat also blocks a turn retry if it would discard a `computer_act` call, even when the stream ended before a result arrived.
Check the app before sending a new request.

A new MCP config leaves the bundled Terminal off.
`terminalEnabled: true` starts it with the packaged Electron executable.
`APP_USER_DATA_PATH` selects the profile directory before the instance lock.

On Linux with a nonblank `WAYLAND_DISPLAY`, the bundled MCP server uses AUV Wayland automatically.
Chat can use `computer_observe` to get a full-display screenshot.
`computer_verify` with `screenshot_ready` requests a screenshot and returns PNG metadata. AUV can reuse a frame.
The portal can prompt for screen sharing. The Host allows 130 seconds for an observation or PNG verification response.
Terminal and PTY access do not depend on AUV startup or capture.
The Wayland backend does not send desktop input.

## Computer use

The desktop chat composer starts with **Use computer** on. Turn it off to send a request without desktop access.
The selection is local to the composer. A new composer starts with it on. While a request runs, its selection is locked.
Turn it off before sending messages that must not receive computer-use tools.

Only the current selection grants access, including retries and tool reruns. Historical messages do not grant access.
The selected request receives `computer_use` and `computer_use_read_image`.
The first tool accepts AUV arguments for command help.
Use `["invoke", "--help"]` and command-specific help to discover supported operations.
Native observation, screenshot reads, and history previews are currently denied without trusted observation scope and capture provenance.
Trusted window capture requires lifecycle binding at dispatch. Window titles and model-supplied targets do not grant access.
This containment does not establish admission for visual tasks. See `docs/ai/adr/2026-11-09-native-observation-admission.md`.

Electron starts a private AUV daemon with the matching AUV SDK and CLI 0.0.43 on demand, over a private Unix socket or Windows named pipe.
Each CLI call runs its command on that daemon. The CLI and the daemon both write their traces and artifacts to the same store.
It serializes commands across windows, stores artifacts under the app's user-data directory, and stops the daemon during app shutdown.
The CLI runs without a shell. Model arguments cannot change the device, endpoint, run, or storage root.
Nonzero exits retain AUV output and failure details as tool errors. A zero exit code does not prove that the intended UI change occurred.

On macOS, grant Accessibility and Screen Recording permissions to AIRI when the OS requests them.
The packaged app is its own TCC responsible process, also when a terminal or Steam starts it.
A development run uses the permissions of the terminal that starts it.
Some application actions also need Automation permission. Available commands depend on the OS and AUV backend.
Use this feature for local native applications. It does not expose a remote-device gateway or replace the separate `services/computer-use-mcp` service.

The desktop package includes the platform CLI as an optional dependency and unpacks its executable from ASAR.
Do not omit optional dependencies when building an installer. Linux musl does not have a matching CLI in this version.

## Fullscreen workspace

The fullscreen workspace is an experiment, and it is off by default. It shows settings and the chat beside the character, in a workspace that covers the work area.
Turn on **Fullscreen workspace** in the experimental features of the system settings. Then choose a window mode:

- **Single window**: the main window grows over the work area and becomes the workspace.
- **Separate window**: a window of its own shows the workspace with its own view of the character. The main window stays on the desktop, above that window.

The two modes differ only in the window that hosts the workspace. Both use the same parts in `src/renderer`:

- `components/fullscreen/surfaces.ts` is the registry of the surfaces, such as settings and the chat.
- `stores/fullscreen.ts` holds the phase of the mode, the surface that shows, and the surfaces that stay mounted.
- `composables/use-fullscreen-layout.ts` holds the surface width, its drag, and the place of the character.
- `components/fullscreen/fullscreen-overlay.vue` shows the island and the surface. `fullscreen-backdrop.vue` shows the backdrop.

Each host adds only what its window needs:

- `pages/index.vue` is the page of the main window. It runs the open and close transitions, because the main window moves and grows.
- `pages/workspace.vue` is the page of the separate window. The window covers the work area from the start.
- In `src/main`, `windows/main` and `windows/workspace` answer the same fullscreen events for their windows.
- `src/main/index.ts` opens settings and the fullscreen chat where the mode says.

To add a surface, add an entry to `fullscreenSurfaces`, and add its id to `FullscreenSurfaceId` in `src/shared/eventa`.
The island then shows its button, and its panel stays mounted until the mode closes. The routes under its `prefixes` sit under the page of each host.

When the user changes the window mode, `moveFullscreen` in `src/main/windows/shared/fullscreen.ts` moves the workspace.
It packs the surfaces of the old window, closes that window through its pages, and opens the pack in the new window.
A page with unsaved changes can stop the move. A panel that holds state calls `useFullscreenCarry(surface, { collect, restore })`.
The chat carries its unsent draft this way, and settings carry the page that shows.

The view of the character in the separate window is a second render. It only renders the model, so the main window stays the one host of voice.
It does not follow speech or expressions.

## Card windows

A card of a reply can open in a window of its own. **Move to desktop** under the card opens the window. **Move to chat** closes it.

The window shows the whole card at one scale. A pull on an edge or a corner changes the scale. The corners also take the arrow keys. The card keeps the layout that it has in the chat, and the window follows the height of the card.
On native Wayland, an app cannot place its windows. There, only the right edge, the bottom edge, and the corner between them change the scale.

- `src/main/windows/card-windows` creates the windows, computes their bounds, and tells the chats which cards have a window. One hidden window stays loaded for the next card.
- `src/renderer/pages/card-window.vue` draws the card that the main process names, and reports its height and the pull of the hand.
- `src/renderer/composables/use-card-windows.ts` connects a chat to the windows. `InteractiveArea.vue` provides it to the replies.

## Dependencies

The main process bundles every package in `devDependencies`. The renderer bundles all packages.
electron-builder copies only `dependencies` and `optionalDependencies` into `app.asar`.

- Add a pure JS package to `devDependencies`, also when the main process imports it at runtime.
- Add a package to `dependencies` only when it loads a `.node` file or another binary file at runtime.

A package in `dependencies` stays external in the main bundle. electron-builder then copies it and its dependency tree into `app.asar`.

## Verification

Run the focused runtime tests:

```sh
pnpm -F @proj-airi/stage-tamagotchi exec vitest run src/main/services/airi/computer-use/runtime.test.ts
```

Run the tests of the fullscreen workspace:

```sh
pnpm -F @proj-airi/stage-tamagotchi exec vitest run src/renderer/stores/fullscreen.test.ts src/renderer/window-context.test.ts src/main/windows/chat/mode-switch.test.ts src/main/windows/shared/fullscreen.test.ts
```

Set `AIRI_COMPUTER_USE_LIVE=1` to include the bundled CLI/private-daemon test.
It invokes help and an invalid argument, without injecting desktop input.
For renderer verification, launch with `APP_REMOTE_DEBUG=true` and an unused `APP_REMOTE_DEBUG_PORT`, then attach `agent-browser` to the chat CDP target.

## Local WebStorm reference check

The local command asks WebStorm for a declaration at one saved JavaScript or
TypeScript position. It uses the desktop MCP client and does not register a
Chat tool. It does not change the AIRI or WebStorm configuration.

Use a trusted WebStorm MCP server on the same machine. Supply its port, the
canonical ASCII project path, and a source directory relative to that project.
Use forward slashes for relative paths. Do not run this command through a
client that forwards private paths or results.

Give the saved reference file's SHA-256, not the target file's hash. Use
zero-based UTF-16 line and character offsets. The result ranges are half-open.

```sh
pnpm -F @proj-airi/stage-tamagotchi exec tsx scripts/inspect-ide-reference.ts \
  --project /home/user/demo --scope src --port 64321 --file app.ts \
  --line 4 --character 6 --revision <saved-reference-sha256>
```

The command contacts only the loopback IDE endpoint and calls only its
read-only symbol lookup. It returns relative paths, saved byte hashes, and
name ranges. It does not return Quick Documentation or source text.

A resolved result contains one usable WebStorm candidate. Saved byte hashes
do not identify the WebStorm index or its unsaved buffers. A partial result
can contain no candidate. It does not prove that the definition is absent.
Aliases are not forced to match the target's name. The adapter does not
guess a target when WebStorm reports only an unsupported declaration or
an index error.

When WebStorm returns a saved, single-line named import alias, the command
can ask about the imported name once. Both lookups share one time limit.
It does not follow default, namespace, multiline, or ambiguous imports.

## Local TypeScript reference check

Use this separate command for a saved JavaScript or TypeScript snapshot. It
runs the installed TypeScript language service in memory. It does not start
WebStorm, add a Chat tool, or fall back to another provider.

The `@proj-airi/saved-source-navigation` resolver receives only the selected snapshots.
The command checks the file list and saved revisions.

Supply the saved reference file's SHA-256, zero-based UTF-16 position, and
each other file the service can read. With the workspace tools installed,
run this command from the desktop app directory:

```sh
node --import tsx scripts/inspect-typescript-reference.ts \
  --project /home/user/demo --scope src --file app.ts \
  --line 4 --character 6 --revision <saved-reference-sha256> \
  --include lib/index.ts --include lib/definition.ts --alias '@app/*=lib/*'
```

The source and includes are relative to the source directory. The limit is
64 files, 1 MiB per file, and 4 MiB for the snapshot. The service resolves
relative specifiers, explicit alias mappings, and ambient modules declared in
the listed files. An alias has an exact key and target, or one trailing wildcard
on each side. The service does not load
project configs, plugins, packages, or source outside the selected files.

The index revision identifies the captured bytes and compiler settings.
It does not identify an editor buffer or a complete project. An unresolved
import or triple-slash path or type reference keeps a single candidate partial.
Multiple locations stay ambiguous. A module path can point to the start of a
file with a zero-length range. If the list includes the module, a namespace
reference can point to the import in code or JSDoc.

For a list you use again, put a JSON file in the source directory. Give sorted
relative paths, including the reference file. Use sorted explicit aliases if
needed. A preview does not grant access or open source files.

~~~json
{
  "files": ["app.ts", "lib/definition.ts", "lib/index.ts"],
  "aliases": ["@app/*=lib/*"]
}
~~~

~~~sh
node --import tsx scripts/inspect-typescript-reference-list.ts preview \
  --project /home/user/demo --scope src --manifest reference-list.json
~~~

To run a lookup, replace `preview` with `lookup` and add
`--file`, `--line`, `--character`, and `--revision`. In a local terminal,
review the displayed list and type the confirmation for that run. This is a
local confirmation, not proof of identity. A changed list, directory, or
listed file invalidates it. No approval is saved.

### Local reference regression checks

With the workspace tools already installed, run the focused checks from the
desktop app directory:

```sh
node --import tsx scripts/check-local-reference.ts --scratch /absolute/test-storage
```

Choose an existing directory with an ASCII path on a drive you allow the test to write. The
command makes and cleans its own temporary subdirectory. It has no default
scratch directory, does not start an IDE, and does not run the browser test
configuration. Run it explicitly. The default Vitest and CI suites do not
include it.

The checks use the real TypeScript service on synthetic files. They exercise
the local manifest lifecycle in process. That is separate from testing
confirmation input through a terminal.
