<script setup lang="ts">
import {
  AgyStatusControl,
  ProviderSettingsContainer,
  ProviderSettingsLayout,
} from '@proj-airi/stage-ui/components'
import { useAgyStatus } from '@proj-airi/stage-ui/composables/use-agy-status'
import { useProviderValidation } from '@proj-airi/stage-ui/composables/use-provider-validation'
import { useConsciousnessStore } from '@proj-airi/stage-ui/stores/modules/consciousness'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { Alert, Button } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { watch } from 'vue'

const providerId = 'agy-cli'
const { t, router, providerMetadata } = useProviderValidation(providerId)
const { connection, error, loginOpened } = useAgyStatus()
const providerStore = useProviderStore()
const { activeProvider } = storeToRefs(useConsciousnessStore())

// The CLI needs no form, so a signed-in CLI is a configured provider.
watch(connection, async (state) => {
  if (state !== 'signed-in')
    return
  await providerStore.initializeProvider(providerId)
  await providerStore.forceProviderConfigured(providerId)
}, { immediate: true })

function useForChat() {
  activeProvider.value = providerId
  router.push('/settings/modules/consciousness')
}
</script>

<template>
  <ProviderSettingsLayout
    :provider-name="providerMetadata?.localizedName"
    :provider-icon="providerMetadata?.icon"
    :on-back="() => router.back()"
  >
    <ProviderSettingsContainer>
      <div :class="['flex flex-col gap-4']">
        <p :class="['text-sm text-neutral-600 dark:text-neutral-300']">
          {{ t('settings.pages.providers.provider.agy-cli.description') }}
        </p>
        <AgyStatusControl />
        <Alert v-if="connection === 'not-installed'" tone="danger">
          {{ t('settings.pages.providers.provider.agy-cli.not-installed') }}
        </Alert>
        <Alert v-else-if="error" tone="danger">
          {{ error }}
        </Alert>
        <Alert v-if="loginOpened" tone="info" live="polite">
          {{ t('settings.pages.providers.provider.agy-cli.sign-in-hint') }}
        </Alert>
        <div v-if="connection === 'signed-in'">
          <Button @click="useForChat">
            {{ t('settings.pages.providers.provider.agy-cli.use-for-chat') }}
          </Button>
        </div>
      </div>
    </ProviderSettingsContainer>
  </ProviderSettingsLayout>
</template>

<route lang="yaml">
meta:
  layout: settings
  stageTransition:
    name: slide
</route>
