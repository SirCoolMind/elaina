<script setup lang="ts">
import type { ModuleState, ModuleStatus } from '../../libs/module-status'
import type { ProviderDeployment, ProviderPricing } from '../../libs/providers/attributes'

import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  title: string
  description?: string
  icon?: string
  iconColor?: string
  iconImage?: string
  to: string
  configured?: boolean
  syncState?: 'synced' | 'pending' | 'not-uploaded'
  pricing?: ProviderPricing
  deployment?: ProviderDeployment
  beginnerRecommended?: boolean
  /** The current choice, for example a provider and its model. */
  selection?: string
  /** What the item can do now. It replaces the light of `configured`. */
  status?: ModuleStatus
}>()

const { t } = useI18n()

const syncIcons = {
  'synced': {
    className: 'i-solar:cloud-check-outline',
    label: () => t('settings.pages.providers.sync.synced'),
  },
  'pending': {
    className: 'i-solar:cloud-upload-outline',
    label: () => t('settings.pages.providers.sync.pending'),
  },
  'not-uploaded': {
    className: 'i-solar:cloud-cross-outline',
    label: () => t('settings.pages.providers.sync.not-uploaded'),
  },
} as const

const OFF_LIGHT = 'border-2 border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-900'
const statusLooks: Record<ModuleState, { light: string, text: string, label: () => string }> = {
  'online': { light: 'bg-green-500', text: 'text-green-700 dark:text-green-400', label: () => t('settings.pages.modules.status.online') },
  'ready': { light: 'bg-green-500', text: 'text-green-700 dark:text-green-400', label: () => t('settings.pages.modules.status.ready') },
  'on': { light: 'bg-green-500', text: 'text-green-700 dark:text-green-400', label: () => t('settings.pages.modules.status.on') },
  'offline': { light: 'bg-red-500', text: 'text-red-700 dark:text-red-400', label: () => t('settings.pages.modules.status.offline') },
  'failed': { light: 'bg-red-500', text: 'text-red-700 dark:text-red-400', label: () => t('settings.pages.modules.status.failed') },
  'not-set-up': { light: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400', label: () => t('settings.pages.modules.status.not-set-up') },
  'checking': { light: 'bg-neutral-300 dark:bg-neutral-600', text: 'text-neutral-500 dark:text-neutral-400', label: () => t('settings.pages.modules.status.checking') },
  'off': { light: OFF_LIGHT, text: 'text-neutral-500 dark:text-neutral-400', label: () => t('settings.pages.modules.status.off') },
}
const statusLook = computed(() => props.status ? statusLooks[props.status.state] : undefined)
const light = computed(() => statusLook.value?.light ?? (props.configured ? 'bg-green-500 shadow-lg' : OFF_LIGHT))

const syncIcon = computed(() => props.syncState ? syncIcons[props.syncState] : undefined)
</script>

<template>
  <div
    :class="[
      'menu-icon-status-item',
      'h-full w-full flex flex-col cursor-pointer of-hidden rounded-xl',
      'bg-neutral-50 dark:bg-neutral-800',
      'border-2 border-solid border-neutral-100 dark:border-neutral-800/25 hover:border-primary-500/30 dark:hover:border-primary-400/30',
      'drop-shadow-none hover:drop-shadow-[0px_4px_4px_rgba(220,220,220,0.4)] active:drop-shadow-[0px_0px_0px_rgba(220,220,220,0.25)] dark:hover:drop-shadow-none',
      'transition-all duration-400 ease-in-out',
    ]"
  >
    <RouterLink
      :to="props.to"
      :class="[
        'menu-icon-status-item-link',
        'relative w-full flex flex-1 flex-row items-start overflow-hidden rounded-lg p-5 text-left',
        'bg-white dark:bg-neutral-900',
        'transition-all duration-400 ease-in-out',
      ]"
    >
      <div :class="['z-1 min-w-0 flex-1']">
        <div :class="['menu-icon-status-item-title', 'text-lg font-normal', 'transition-all duration-400 ease-in-out']">
          {{ props.title }}
        </div>
        <div :class="['menu-icon-status-item-description', 'text-sm text-neutral-500 dark:text-neutral-400', 'transition-all duration-400 ease-in-out']">
          <span>{{ props.description || '' }}</span>
        </div>
        <div
          v-if="props.selection"
          :title="props.selection"
          :class="['mt-2 mr-14', 'line-clamp-2 break-words text-sm font-medium', 'text-neutral-800 dark:text-neutral-200']"
        >
          {{ props.selection }}
        </div>

        <div v-if="props.pricing || props.deployment || props.beginnerRecommended" :class="['mt-2 flex flex-wrap gap-1.5']">
          <div
            v-if="props.beginnerRecommended"
            :class="['rounded-md px-1.5 py-0.5', 'text-[10px] text-white font-bold tracking-wider uppercase', 'bg-green-500']"
          >
            {{ $t('settings.pages.providers.labels.recommended') }}
          </div>
          <div
            v-if="props.pricing"
            :class="[
              'rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase',
              'bg-neutral-500/10 text-neutral-600 dark:bg-neutral-400/15 dark:text-neutral-300',
            ]"
          >
            {{ props.pricing === 'free' ? t('settings.pages.providers.filters.free') : t('settings.pages.providers.filters.paid') }}
          </div>
          <div
            v-if="props.deployment"
            :class="[
              'rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase',
              'bg-neutral-500/10 text-neutral-600 dark:bg-neutral-400/15 dark:text-neutral-300',
            ]"
          >
            {{ props.deployment === 'local' ? t('settings.pages.providers.filters.local') : t('settings.pages.providers.filters.cloud') }}
          </div>
        </div>
      </div>
      <template v-if="props.icon">
        <div
          :class="['menu-icon-status-item-icon', props.icon, 'absolute right-0 size-16 translate-y-2 grayscale-100', 'transition-all duration-400 ease-in-out', 'text-neutral-400/50 dark:text-neutral-600/50']"
        />
      </template>
      <template v-if="props.iconColor">
        <div
          :class="['menu-icon-status-item-icon-color', props.iconColor, 'absolute right-0 size-16 translate-y-2 grayscale-100', 'transition-all duration-400 ease-in-out', 'text-neutral-400/50 dark:text-neutral-600/50']"
        />
      </template>
      <template v-if="props.iconImage">
        <img
          :src="props.iconImage"
          :class="['menu-icon-status-item-icon-image', 'absolute right-0 size-16 translate-y-2 grayscale-100', 'transition-all duration-400 ease-in-out']"
        >
      </template>
    </RouterLink>
    <span
      v-if="syncIcon"
      role="img"
      :aria-label="syncIcon.label()"
      :title="syncIcon.label()"
      :class="[
        syncIcon.className,
        'absolute right-3 top-3 z-2 size-4',
        'text-neutral-400 dark:text-neutral-500',
      ]"
    />
    <div :class="['z-1 min-w-0 flex items-center gap-2 p-2 text-sm']">
      <div :class="['size-4 shrink-0 rounded-full', light]" />
      <template v-if="statusLook">
        <span :class="['shrink-0 font-medium', statusLook.text]">{{ statusLook.label() }}</span>
        <span
          v-if="props.status?.detail"
          :title="props.status.detail"
          :class="['min-w-0 truncate text-neutral-500 dark:text-neutral-400']"
        >{{ props.status.detail }}</span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.menu-icon-status-item {
  position: relative;
  overflow: hidden;
}

.menu-icon-status-item::before {
  --at-apply: 'bg-gradient-to-r from-primary-500/0 to-primary-500/0 dark:from-primary-400/0 dark:to-primary-400/0';
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  width: 25%;
  height: 100%;
  transition: all 0.4s ease-in-out;
  mask-image: linear-gradient(120deg, white 100%);
  opacity: 0;
}

.menu-icon-status-item:hover::before,
.menu-icon-status-item._hover::before {
  --at-apply: 'bg-gradient-to-r from-primary-500/20 via-primary-500/10 to-transparent dark:from-primary-400/20 dark:via-primary-400/10 dark:to-transparent';
  width: 50%;
  opacity: 1;
}

.menu-icon-status-item-link::after {
  --at-apply: 'bg-dotted-[neutral-200/80] hover:bg-dotted-[primary-300/50] dark:bg-dotted-[neutral-700/40] dark:hover:bg-dotted-[primary-200/20]';
  position: absolute;
  inset: 0;
  z-index: -2;
  width: 100%;
  height: 100%;
  background-size: 10px 10px;
  content: '';
  mask-image: linear-gradient(165deg, white 30%, transparent 50%);
  transition: all 0.4s ease-in-out;
}

.menu-icon-status-item-icon-color {
  opacity: 0.5;
}

.menu-icon-status-item:hover .menu-icon-status-item-title,
.menu-icon-status-item._hover .menu-icon-status-item-title {
  --at-apply: text-primary-600;
}

.menu-icon-status-item:hover .menu-icon-status-item-description,
.menu-icon-status-item._hover .menu-icon-status-item-description {
  --at-apply: text-primary-600;
  opacity: 0.8;
}

.menu-icon-status-item:hover .menu-icon-status-item-icon,
.menu-icon-status-item._hover .menu-icon-status-item-icon,
.menu-icon-status-item:hover .menu-icon-status-item-icon-color,
.menu-icon-status-item._hover .menu-icon-status-item-icon-color {
  --at-apply: text-primary-500;
  scale: 1.2;
}

.dark .menu-icon-status-item:hover .menu-icon-status-item-title,
.dark .menu-icon-status-item._hover .menu-icon-status-item-title {
  --at-apply: text-primary-300;
}

.dark .menu-icon-status-item:hover .menu-icon-status-item-description,
.dark .menu-icon-status-item._hover .menu-icon-status-item-description {
  --at-apply: text-primary-300;
  opacity: 0.8;
}

.dark .menu-icon-status-item:hover .menu-icon-status-item-icon,
.dark .menu-icon-status-item._hover .menu-icon-status-item-icon,
.dark .menu-icon-status-item:hover .menu-icon-status-item-icon-color,
.dark .menu-icon-status-item._hover .menu-icon-status-item-icon-color {
  --at-apply: text-primary-400;
}
</style>
