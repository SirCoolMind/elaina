<script setup lang="ts">
import type { ProviderMetadata } from '@proj-airi/stage-ui/libs/providers/metadata'

import { errorMessageFrom } from '@moeru/std'
import { ProviderApiKeyInput, ProviderBaseUrlInput } from '@proj-airi/stage-ui/components'
import { providerSettingsRouteOf } from '@proj-airi/stage-ui/libs/providers/metadata'
import { useProviderConfigStore } from '@proj-airi/stage-ui/stores/providers/config'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { Alert, Button } from '@proj-airi/ui'
import { computed, onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

/**
 * The key and the address of a provider. Every session of the provider shares them.
 *
 * It checks a complete connection when it opens, and then loads the models. Mount it again for another provider.
 */
const props = defineProps<{ provider: ProviderMetadata }>()

const { t } = useI18n()
const route = useRoute()
const providersStore = useProviderStore()
const configStore = useProviderConfigStore()

const apiKey = shallowRef('')
const baseUrl = shallowRef('')
/** The connection fields of the provider schema. A provider without credentials keeps its few settings on its own page. */
const fields = shallowRef<{ apiKey?: { required: boolean }, baseUrl?: { required: boolean } }>({})
const status = shallowRef<'loading' | 'idle' | 'checking' | 'connected' | 'failed'>('loading')
const reason = shallowRef('')
/** A working connection needs no change, so its fields stay closed until the user opens them. */
const editing = shallowRef(false)

const settingsRoute = computed(() => {
  const to = providerSettingsRouteOf(props.provider)
  return to === route.path ? undefined : to
})
const hasFields = computed(() => !!fields.value.apiKey || !!fields.value.baseUrl)
const showsFields = computed(() => editing.value || status.value === 'idle' || status.value === 'failed')
const complete = computed(() => (!fields.value.apiKey?.required || !!apiKey.value.trim())
  && (!fields.value.baseUrl?.required || !!baseUrl.value.trim()))

async function readFields() {
  if (props.provider.requiresCredentials === false)
    return
  const schema = await providersStore.getProviderDefinition(props.provider.id).createProviderConfig({ t }) as unknown as {
    shape?: Record<string, { safeParse: (value: unknown) => { success: boolean } }>
  }
  const field = (key: string) => schema.shape?.[key] && { required: !schema.shape[key].safeParse(undefined).success }
  fields.value = { apiKey: field('apiKey'), baseUrl: field('baseUrl') }
}

/** Saves the changed fields in the provider settings. */
async function commit() {
  const config = configStore.getProviderConfig(props.provider.id)
  const patch: Record<string, string> = {}
  if (fields.value.apiKey && apiKey.value.trim() !== (config?.apiKey ?? ''))
    patch.apiKey = apiKey.value.trim()
  if (fields.value.baseUrl && baseUrl.value.trim() !== (config?.baseUrl ?? ''))
    patch.baseUrl = baseUrl.value.trim()
  if (Object.keys(patch).length === 0)
    return
  await configStore.patchProviderConfig(props.provider.id, patch)
  await providersStore.disposeProviderInstance(props.provider.id)
}

async function check() {
  // The open fields stay during the check, so the focus does not move.
  editing.value = showsFields.value
  if (!complete.value) {
    status.value = 'idle'
    return
  }
  status.value = 'checking'
  reason.value = ''
  try {
    await commit()
    const result = await providersStore.validateProviderSettings(props.provider.id, { ...configStore.getProviderConfig(props.provider.id) })
    if (!result.valid) {
      // A provider of this device knows its models before it is ready, for example before the browser downloads them.
      if (props.provider.requiresCredentials === false && providersStore.supportsModelListing(props.provider.id))
        await providersStore.fetchModelsForProvider(props.provider.id)
      status.value = 'failed'
      reason.value = result.reason
      return
    }
    await configStore.markProviderAdded(props.provider.id)
    if (providersStore.supportsModelListing(props.provider.id))
      await providersStore.fetchModelsForProvider(props.provider.id)
    // The model request reports its error in the store. A local server that is off shows only there.
    reason.value = providersStore.modelLoadError[props.provider.id] ?? ''
    status.value = reason.value ? 'failed' : 'connected'
    editing.value = !!reason.value
  }
  catch (error) {
    status.value = 'failed'
    reason.value = errorMessageFrom(error) ?? ''
  }
}

onMounted(async () => {
  try {
    await providersStore.initializeProvider(props.provider.id)
    await readFields()
    const config = configStore.getProviderConfig(props.provider.id)
    apiKey.value = typeof config?.apiKey === 'string' ? config.apiKey : ''
    baseUrl.value = typeof config?.baseUrl === 'string' ? config.baseUrl : ''
    await check()
  }
  catch (error) {
    status.value = 'failed'
    reason.value = errorMessageFrom(error) ?? ''
  }
})

defineExpose({ commit, status })
</script>

<template>
  <form :class="['flex flex-col gap-4']" @submit.prevent="check">
    <ProviderApiKeyInput
      v-if="showsFields && fields.apiKey"
      v-model="apiKey"
      :provider-name="provider.localizedName"
      :required="fields.apiKey.required"
    />
    <ProviderBaseUrlInput v-if="showsFields && fields.baseUrl" v-model="baseUrl" :required="fields.baseUrl.required" />

    <Alert v-if="status === 'failed'" tone="warning" :title="t('settings.pages.modules.sessions.editor.check-failed')">
      <span :class="['whitespace-pre-wrap break-words']">{{ reason }}</span>
    </Alert>

    <div :class="['flex flex-wrap items-center gap-x-4 gap-y-2 text-sm']">
      <Button
        v-if="showsFields"
        type="submit"
        size="sm"
        :disabled="!complete"
        :loading="status === 'checking'"
      >
        {{ t('settings.pages.modules.sessions.editor.check') }}
      </Button>
      <span role="status" :class="['flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300']">
        <template v-if="status === 'checking' || status === 'loading'">{{ t('settings.pages.modules.sessions.editor.checking') }}</template>
        <template v-else-if="status === 'connected'">
          <span :class="['i-solar:check-circle-bold size-4 text-green-600 dark:text-green-400']" />
          {{ t('settings.pages.modules.sessions.editor.connected') }}
        </template>
      </span>
      <Button v-if="!showsFields && hasFields && status === 'connected'" type="button" size="sm" @click="editing = true">
        {{ t('settings.pages.modules.sessions.editor.edit-connection') }}
      </Button>
      <RouterLink
        v-if="settingsRoute"
        :to="settingsRoute"
        :class="['ml-auto text-neutral-600 underline underline-offset-3 dark:text-neutral-300', 'hover:text-neutral-900 dark:hover:text-white']"
      >
        {{ t('settings.pages.modules.sessions.editor.provider-settings') }}
      </RouterLink>
    </div>
  </form>
</template>
