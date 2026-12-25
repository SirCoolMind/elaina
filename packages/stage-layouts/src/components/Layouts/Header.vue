<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import HeaderLink from './HeaderLink.vue'

const { t } = useI18n()
</script>

<template>
  <header :class="['mb-1 w-full flex items-center justify-between gap-2']">
    <HeaderLink />
    <RouterLink
      to="/settings"
      data-testid="header-settings"
      :aria-label="t('settings.title')"
      :title="t('settings.title')"
      :class="[
        'size-10 flex items-center justify-center rounded-full border-2 outline-none shadow-sm backdrop-blur-md',
        'border-neutral-100/60 bg-neutral-50/70 text-neutral-500 dark:border-neutral-800/30 dark:bg-neutral-800/70 dark:text-neutral-300',
        'hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-primary-500 dark:hover:bg-neutral-800',
        'transition-colors duration-200 ease-in-out',
      ]"
    >
      <span :class="['i-solar:settings-minimalistic-bold-duotone size-5']" aria-hidden="true" />
    </RouterLink>
  </header>
</template>
