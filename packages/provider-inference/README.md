# Provider Inference

`@proj-airi/provider-inference` owns runtime-neutral AIRI provider definitions.

Use this package to list built-in providers, create provider configuration schemas, and create provider instances. The package runs in Node.js and Browser runtimes.

Do not use this package for provider configuration persistence, Vue views, Pinia state, authentication, or Electron-native providers. Those concerns remain in `@proj-airi/stage-ui`.

## Use

```ts
import { getDefinedProvider, listProviders } from '@proj-airi/provider-inference'

const provider = getDefinedProvider('openai-compatible')
const providers = listProviders()
```

Browser-only definitions, such as Web Speech API, load in Node.js. Their availability hook returns `false` when the required Browser capability is absent.

The root entry exports Sherpaw model presets and a definition factory. Vite plugins can use `@proj-airi/provider-inference/sherpaw-transcription/models` to load only model metadata. The presets include stable IDs, languages, recognizer types, pinned revisions, and artifact URLs. Neither entry downloads or loads model files.

`createSherpawTranscriptionDefinition` owns recognition, Worker cleanup, and the first model choice.
The host supplies exposed models, a Worker URL, a fetch function, and the current interface language.
The host also reports whether it runs on mobile. Chinese and English default to X-ASR on desktop and Paraformer on mobile.
`stage-ui` supplies these resources and adds the Hearing settings view.

Use `@proj-airi/stage-ui` for saved provider configuration, Vue settings views, Pinia state, authentication, and Electron-native providers. Do not use this package to manage those application concerns.

## Verify

Run the package checks from the workspace root:

```text
pnpm -F @proj-airi/provider-inference typecheck
pnpm -F @proj-airi/provider-inference test:node
pnpm -F @proj-airi/provider-inference test:browser
pnpm -F @proj-airi/provider-inference build
```

## Generation protocols

OpenAI Compatible configurations accept `api: 'chat-completions' | 'responses'` and default to `chat-completions`. Saved protocol choices take precedence. The provider settings page renders this field as an API protocol selector.

`ProviderDefinition` owns configuration and instance creation. `getGenerationProvider(instance)` adapts SDK Chat instances at that boundary.
`GenerationProvider.generation(model, options)` selects a protocol and returns its request configuration.
Core-agent receives this single interface and projects context directly into the selected protocol.
Protocol defaults and native tools remain provider-owned policy. The validation probe uses the selected protocol.
`generationProtocolDefinitions` owns the display metadata for every protocol.
Provider schemas use `generationProtocolOptions` to keep selector labels consistent.
Adding a protocol requires a request type and a matching metadata entry. TypeScript reports an incomplete registry or provider request switch.

```ts
const definition = getDefinedProvider('openai-compatible')
const provider = await definition.createProvider({
  apiKey: 'your-key',
  baseUrl: 'https://example.com/v1/',
  api: 'responses',
})
```

User-configured providers send Responses requests directly to their configured endpoint with their own API key. They do not require AIRI backend changes or Flux billing.
OpenAI Compatible defaults to Chat Completions and lets the user select Responses.

## Model metadata

A provider can read a [model-bank](https://github.com/lobehub/lobehub/tree/canary/packages/model-bank) catalog. Catalog data only enriches exact model IDs on the matching endpoint.
Custom endpoints receive no catalog metadata. There is no separate online catalog request or cache.

`ModelInfo.metadata` uses model-bank's exported `AIChatModelCard` contract for abilities, settings, and pricing.
Currency and fixed, tiered, or lookup pricing remain intact. Catalog prices are advisory data, not Flux billing quotes.
Reported search abilities do not select a native tool implementation.

Generation validation uses the configured model before consulting the endpoint model list.

## Thinking controls

`capabilities.chat.reasoning.of(model, config)` returns the thinking choices of a model: effort levels, `disabled`, or `enabled`, with the default of the model.
The provider reads the saved config. A protocol without thinking controls lists no choices, and a thinking mode of the provider names the default.
`catalogReasoning` reads them from the pinned `@xsai-ext/providers-data` catalog. Its options add levels for budget models and choices for unlisted models.
`resolveReasoning` maps a requested choice to one that the model accepts. `disabled` becomes the lowest level on a model that always thinks.
A provider without `reasoning` sends requests without a thinking field.

Claude gets levels on the Messages API, for a model with a default effort or with effort levels and no token budget in the catalog.
A chosen level sends `output_config.effort` and adaptive thinking with `display: 'summarized'`. `disabled` sends `thinking: { type: 'disabled' }`.
`fitRequest` applies the catalog entry of the model: the output limit, tools without `strict`, and the tool choices and sampling settings that the model accepts.
A request leaves out the thinking of earlier turns, because the system prompt of AIRI changes between turns.
A thinking block that fails the [prefix check](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks) inside a turn gets one retry with `drop_block`.
Messages requests of Anthropic and Anthropic Compatible use [prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) with the default five-minute lifetime.
`markCacheBreakpoints` puts one breakpoint after the system prompt and one on the last text before the current turn.
The request-level `cache_control` covers the steps of the current turn.
The current turn gets no breakpoint of its own, because its runtime context and its thinking change in the next turn.
