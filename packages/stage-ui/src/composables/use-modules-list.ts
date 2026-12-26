import type { BeatSyncDetectorState } from '@proj-airi/stage-shared/beat-sync'

import type { ModuleStatus } from '../libs/module-status'

import { getBeatSyncState, isBeatSyncSupported, listenBeatSyncStateChange } from '@proj-airi/stage-shared/beat-sync'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import factorioIcon from '../assets/factorio-simple.png'

import { moduleStatusOf, selectionTextOf } from '../libs/module-status'
import { useMcpStore } from '../stores/mcp'
import { useArtistryStore } from '../stores/modules/artistry'
import { useConsciousnessStore } from '../stores/modules/consciousness'
import { useDiscordStore } from '../stores/modules/discord'
import { useFactorioStore } from '../stores/modules/gaming-factorio'
import { useMinecraftStore } from '../stores/modules/gaming-minecraft'
import { resolveActiveTranscriptionModel, useHearingStore } from '../stores/modules/hearing'
import { useHomeAssistantStore } from '../stores/modules/home-assistant'
import { usePhotonStore } from '../stores/modules/photon'
import { useSpeechStore } from '../stores/modules/speech'
import { useStickersStore } from '../stores/modules/stickers'
import { useVisionStore } from '../stores/modules/vision'
import { useWebSearchStore } from '../stores/modules/web-search'
import { useProviderConfigStore } from '../stores/providers/config'
import { useProviderStore } from '../stores/providers/provider'
import { useToolCardsStore } from '../stores/tool-cards'
import { useProviderConnections } from './use-provider-connections'

export interface Module {
  id: string
  name: string
  description: string
  icon?: string
  iconColor?: string
  iconImage?: string
  to: string
  configured: boolean
  category: string
  /** The chosen provider, model, and voice, for example "LM Studio · qwen". It is empty when nothing is chosen. */
  selection?: string
  status: ModuleStatus
}

interface ProviderModule {
  enabled: boolean
  configured: boolean
  provider: string
  model: string
  voice?: string
}

export function useModulesList() {
  const { t } = useI18n()

  // Initialize stores
  const consciousnessStore = useConsciousnessStore()
  const speechStore = useSpeechStore()
  const stickersStore = useStickersStore()
  const hearingStore = useHearingStore()
  const visionStore = useVisionStore()
  const discordStore = useDiscordStore()
  const photonStore = usePhotonStore()
  const webSearchStore = useWebSearchStore()
  const minecraftStore = useMinecraftStore()
  const factorioStore = useFactorioStore()
  const homeAssistantStore = useHomeAssistantStore()
  const artistryStore = useArtistryStore()
  const mcpStore = useMcpStore()
  const toolCardsStore = useToolCardsStore()
  const providersStore = useProviderStore()
  const providerConfigStore = useProviderConfigStore()
  const beatSyncState = ref<BeatSyncDetectorState>()
  const beatSyncSupported = isBeatSyncSupported()

  minecraftStore.initialize()

  /** The modules that need a provider, as their settings pages show them. */
  const providerModules = computed(() => {
    const hearingProvider = hearingStore.activeTranscriptionProvider
    const speechProvider = speechStore.activeSpeechProvider === 'speech-noop' ? '' : speechStore.activeSpeechProvider
    return {
      consciousness: { enabled: true, configured: consciousnessStore.configured, provider: consciousnessStore.activeProvider, model: consciousnessStore.activeModel },
      speech: {
        enabled: speechStore.enabled,
        configured: speechStore.configured,
        provider: speechProvider,
        model: speechStore.activeSpeechModel,
        voice: speechStore.activeSpeechVoice?.name || speechStore.activeSpeechVoiceId,
      },
      hearing: {
        enabled: hearingStore.enabled,
        configured: hearingStore.configured,
        provider: hearingProvider,
        model: resolveActiveTranscriptionModel(hearingStore.activeTranscriptionModel, providerConfigStore.getProviderConfig(hearingProvider)),
      },
      vision: { enabled: visionStore.enabled, configured: visionStore.configured, provider: visionStore.activeProvider, model: visionStore.activeModel },
    } satisfies Record<string, ProviderModule>
  })
  const connections = useProviderConnections(() => Object.values(providerModules.value).filter(module => module.enabled).map(module => module.provider))

  function providerModuleFields(id: keyof typeof providerModules.value) {
    const module: ProviderModule = providerModules.value[id]
    if (!module.provider)
      return { configured: module.configured, status: moduleStatusOf(module) }
    return {
      configured: module.configured,
      selection: selectionTextOf([
        providersStore.availableProvidersMetadata.find(provider => provider.id === module.provider)?.localizedName ?? module.provider,
        providersStore.getModelsForProvider(module.provider).find(model => model.id === module.model)?.name ?? module.model,
        module.voice,
      ]),
      status: moduleStatusOf({ ...module, connection: connections.value[module.provider] }),
    }
  }

  /** The fields of a module without a provider to check. `enabled` is its switch, for a module that also needs a setup. */
  function switchFields(configured: boolean, enabled = configured) {
    const state = enabled ? 'not-set-up' : 'off'
    return { configured, status: { state: configured ? 'on' : state } satisfies ModuleStatus }
  }

  const modulesList = computed<Module[]>(() => [
    {
      id: 'consciousness',
      name: t('settings.pages.modules.consciousness.title'),
      description: t('settings.pages.modules.consciousness.description'),
      icon: 'i-solar:ghost-bold-duotone',
      to: '/settings/modules/consciousness',
      ...providerModuleFields('consciousness'),
      category: 'essential',
    },
    {
      id: 'speech',
      name: t('settings.pages.modules.speech.title'),
      description: t('settings.pages.modules.speech.description'),
      icon: 'i-solar:user-speak-rounded-bold-duotone',
      to: '/settings/modules/speech',
      ...providerModuleFields('speech'),
      category: 'essential',
    },
    {
      id: 'hearing',
      name: t('settings.pages.modules.hearing.title'),
      description: t('settings.pages.modules.hearing.description'),
      icon: 'i-solar:microphone-3-bold-duotone',
      to: '/settings/modules/hearing',
      ...providerModuleFields('hearing'),
      category: 'essential',
    },
    {
      id: 'vision',
      name: t('settings.pages.modules.vision.title'),
      description: t('settings.pages.modules.vision.description'),
      icon: 'i-solar:eye-closed-bold-duotone',
      to: '/settings/modules/vision',
      ...providerModuleFields('vision'),
      category: 'essential',
    },
    {
      id: 'stickers',
      name: t('settings.pages.modules.stickers.title'),
      description: t('settings.pages.modules.stickers.description'),
      icon: 'i-solar:sticker-smile-circle-bold-duotone',
      to: '/settings/modules/stickers',
      ...switchFields(stickersStore.enabled),
      category: 'essential',
    },
    {
      id: 'web-search',
      name: t('settings.pages.modules.web-search.title'),
      description: t('settings.pages.modules.web-search.description'),
      icon: 'i-solar:magnifer-bold-duotone',
      to: '/settings/modules/web-search',
      ...switchFields(webSearchStore.configured, webSearchStore.enabled),
      category: 'essential',
    },
    {
      id: 'artistry',
      name: t('settings.pages.modules.artistry.title'),
      description: t('settings.pages.modules.artistry.description'),
      icon: 'i-solar:palette-bold-duotone',
      to: '/settings/modules/artistry',
      ...switchFields(artistryStore.configured),
      category: 'essential',
    },
    {
      id: 'memory-short-term',
      name: t('settings.pages.modules.memory-short-term.title'),
      description: t('settings.pages.modules.memory-short-term.description'),
      icon: 'i-solar:bookmark-bold-duotone',
      to: '/settings/modules/memory-short-term',
      ...switchFields(false),
      category: 'essential',
    },
    {
      id: 'tool-cards',
      name: t('settings.pages.modules.tool-cards.title'),
      description: t('settings.pages.modules.tool-cards.description'),
      icon: 'i-solar:widget-5-bold-duotone',
      to: '/settings/modules/tool-cards',
      ...switchFields(toolCardsStore.enabled || toolCardsStore.replyCardsEnabled),
      category: 'essential',
    },
    {
      id: 'messaging-discord',
      name: t('settings.pages.modules.messaging-discord.title'),
      description: t('settings.pages.modules.messaging-discord.description'),
      icon: 'i-simple-icons:discord',
      to: '/settings/modules/messaging-discord',
      ...switchFields(discordStore.configured, discordStore.enabled),
      category: 'messaging',
    },
    {
      id: 'messaging-photon',
      name: t('settings.pages.modules.messaging-photon.title'),
      description: t('settings.pages.modules.messaging-photon.description'),
      icon: 'i-simple-icons:imessage',
      to: '/settings/modules/messaging-photon',
      ...switchFields(photonStore.configured, photonStore.enabled),
      category: 'messaging',
    },
    {
      id: 'gaming-minecraft',
      name: t('settings.pages.modules.gaming-minecraft.title'),
      description: t('settings.pages.modules.gaming-minecraft.description'),
      iconColor: 'i-vscode-icons:file-type-minecraft',
      to: '/settings/modules/gaming-minecraft',
      ...switchFields(minecraftStore.configured),
      category: 'gaming',
    },
    {
      id: 'gaming-factorio',
      name: t('settings.pages.modules.gaming-factorio.title'),
      description: t('settings.pages.modules.gaming-factorio.description'),
      iconImage: factorioIcon,
      to: '/settings/modules/gaming-factorio',
      ...switchFields(factorioStore.configured, factorioStore.enabled),
      category: 'gaming',
    },
    {
      id: 'home-assistant',
      name: t('settings.pages.modules.home-assistant.title'),
      description: t('settings.pages.modules.home-assistant.description'),
      icon: 'i-solar:home-smile-bold-duotone',
      to: '/settings/modules/home-assistant',
      ...switchFields(homeAssistantStore.configured, homeAssistantStore.enabled),
      category: 'essential',
    },
    {
      id: 'mcp-server',
      name: t('settings.pages.modules.mcp-server.title'),
      description: t('settings.pages.modules.mcp-server.description'),
      icon: 'i-solar:server-bold-duotone',
      to: '/settings/modules/mcp',
      ...switchFields(mcpStore.connected),
      category: 'essential',
    },
    ...(beatSyncSupported
      ? [{
          id: 'beat-sync',
          name: t('settings.pages.modules.beat_sync.title'),
          description: t('settings.pages.modules.beat_sync.description'),
          icon: 'i-solar:music-notes-bold-duotone',
          to: '/settings/modules/beat-sync',
          ...switchFields(beatSyncState.value?.isActive ?? false),
          category: 'essential',
        }]
      : []),
  ])

  const categorizedModules = computed(() => {
    return modulesList.value.reduce((categories, module) => {
      const { category } = module
      if (!categories[category]) {
        categories[category] = []
      }
      categories[category].push(module)
      return categories
    }, {} as Record<string, Module[]>)
  })

  // Define category display names
  const categoryNames = computed(() => ({
    essential: t('settings.pages.modules.categories.essential'),
    messaging: t('settings.pages.modules.categories.messaging'),
    gaming: t('settings.pages.modules.categories.gaming'),
  }))

  // TODO(Makito): We can make this a reactive value from a synthetic store.
  onMounted(() => {
    if (!beatSyncSupported)
      return

    getBeatSyncState().then(initialState => beatSyncState.value = initialState)
    const removeListener = listenBeatSyncStateChange(newState => beatSyncState.value = { ...newState })
    onUnmounted(() => removeListener())
  })

  return {
    modulesList,
    categorizedModules,
    categoryNames,
  }
}
