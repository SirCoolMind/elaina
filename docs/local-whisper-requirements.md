# Local speech server for Elaina: requirements

Elaina can listen through a speech-to-text server on this laptop. The server must follow the rules below.
Elaina needs no code change. She already has a provider for servers that follow the OpenAI format.

Two engines are tested: TinyASR and Whisper Turbo. The local server GlobalSTT has both at the same address, and TinyASR is its default.

## Short version

A program must run on the laptop and answer this request:

```text
POST http://127.0.0.1:8178/v1/audio/transcriptions
```

It receives one WAV recording and returns `{ "text": "what you said" }`.

## What Elaina sends

One request for each sentence that you speak, as `multipart/form-data`:

| Field | Value |
| --- | --- |
| `file` | `recording.wav`: WAV, 16 kHz, mono |
| `model` | The model name from the settings of Elaina |
| `response_format` | `json`, or `verbose_json` when the confidence filter is on |
| `timestamp_granularities[]` | `segment`, only together with `verbose_json` |
| `language`, `prompt` | Optional. Elaina sends them only when they are set |

She also sends the header `Authorization: Bearer <API key>`. A local server can ignore it.

## The GlobalSTT card

**Settings → Modules → Hearing** has a card for GlobalSTT. It needs no API key, and it lists the models of the server.

- `GET /v1/models` gives the models in the OpenAI format. Each entry has an `id`. A `name` and a `description` are optional.
- The `model` field of a transcription request selects the engine. When another engine runs, the server loads the selected one first.

For another server in the OpenAI format, use the card **OpenAI Compatible**.

## What the server must do

1. Listen on `127.0.0.1` with a fixed port. This document uses `8178`. Do not use `0.0.0.0`, because other devices can then reach it.
2. Answer `POST /v1/audio/transcriptions`.
3. Return JSON with a `text` string. For example: `{ "text": "Hello Elaina." }`
4. For `verbose_json`, also return `segments`. Each segment needs `text`, `start`, `end`, and `avg_logprob`.
5. Allow calls from the app (CORS). Without this, the server works in a terminal but not in Elaina.
   - Answer `OPTIONS /v1/audio/transcriptions` with status 200 or 204.
   - Send `Access-Control-Allow-Origin: *` with each answer.
   - Send `Access-Control-Allow-Headers: content-type, authorization`.
6. Keep the model loaded between requests. A load for each sentence makes every answer slow.
7. Return an error status, for example 400 or 500, when it fails. Do not return an empty `text`.
8. For silence or noise, return status 200 with an empty `text`. For `verbose_json`, return an empty `segments` list too.

Elaina finds the start and the end of your speech herself. The server needs no streaming and no microphone access.

With `Access-Control-Allow-Origin: *`, a website in your browser can also call the server while it runs. The server has no private data, so the risk is low.

## TinyASR and Whisper

| | TinyASR | Whisper Turbo |
| --- | --- | --- |
| Best for | Malay, and Malay mixed with English | English, and languages that TinyASR does not have |
| Languages that it detects | English, Malay, Korean | About 100 |
| Languages only on request | Indonesian, Spanish, Italian, Portuguese | None |
| Audio | WAV only | WAV |

Elaina always sends WAV, so both engines can read her recordings.

Two settings in **Settings → Modules → Hearing** need care with TinyASR:

- **Languages you speak:** name all of them, for example `Malay, English, Korean`. With only `English`, the server reads Malay as English and returns nonsense or no text. A language that TinyASR does not have gives status 400.
- **Confidence Threshold:** keep it disabled, or use `-1.5` or lower. In a test with 26 casual recordings, `-1` removed two good sentences, and `-1.5` removed none.

## Laptop requirements for Whisper

| Item | Need | This laptop |
| --- | --- | --- |
| Graphics card | NVIDIA with some free memory | RTX 4050, 6 GB |
| Model | `large-v3-turbo-q5_0` (547 MiB) or `large-v3-turbo` (1.5 GiB) | Start with the small one |
| Disk | About 2 GB for the program and the model | Enough |

Her voice (Kokoro), her 3D body, and LM Studio use the same graphics memory. The small model leaves more room for them.
Whisper Turbo understands English and Malay.

## Whisper server: whisper.cpp

`whisper-server` from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) meets each rule above, when the address is set as below. It needs no Python and no Docker.

1. Download the Windows x64 build with CUDA (`cublas`) from the [releases page](https://github.com/ggml-org/whisper.cpp/releases).
2. Download `ggml-large-v3-turbo-q5_0.bin` from the [model page](https://huggingface.co/ggerganov/whisper.cpp).
3. Start the server in the folder of the program:

   ```powershell
   .\whisper-server.exe -m .\ggml-large-v3-turbo-q5_0.bin -l auto --host 127.0.0.1 --port 8178 --inference-path /v1/audio/transcriptions
   ```

`-l auto` detects the language. The default is English only.

[Speaches](https://github.com/speaches-ai/speaches) is another server in the OpenAI format. Set `ALLOW_ORIGINS='["*"]'` for it.

## Test the server before you connect Elaina

Use any 16 kHz WAV recording:

```powershell
curl.exe http://127.0.0.1:8178/v1/audio/transcriptions -F "file=@test.wav" -F "model=whisper" -F "response_format=json"
```

The answer must contain your words in `text`.

## Connect Elaina

For GlobalSTT:

1. Start the server with the desktop shortcut **Start GlobalSTT**.
2. Open **Settings → Modules → Hearing** and select **GlobalSTT (Local)**.
3. Select a model, and name the languages that you speak.
4. Turn on the microphone and select the input mode **Always on**.

For another server:

1. Open **Settings → Providers** and select **OpenAI Compatible** in the transcription group.
2. Set the API key to any text, for example `local`. The field cannot be empty.
3. Set the base URL to `http://127.0.0.1:8178/v1/`. Keep the last `/`.
4. Open **Settings → Modules → Hearing** and select **OpenAI Compatible**.
5. Set the model to `whisper-large-v3-turbo`. whisper.cpp ignores the name, but the field cannot be empty.
6. Turn on the microphone and select the input mode **Always on**.

The server must run each time you want to talk to her.

## Done when

- [ ] The test command returns your words.
- [ ] The test in the transcription provider page of Elaina returns your words.
- [ ] You speak, and your words appear in her chat.
- [ ] After the first sentence, the text appears in about 1 to 2 seconds. This is a goal, not a measured value.
