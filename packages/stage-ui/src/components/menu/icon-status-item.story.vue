<script setup lang="ts">
import type { ModuleStatus } from '../../libs/module-status'

import IconStatusItem from './icon-status-item.vue'

const statuses: ModuleStatus[] = [
  { state: 'online' },
  { state: 'ready' },
  { state: 'offline', detail: 'No answer from 127.0.0.1:8080' },
  { state: 'failed', detail: 'The program is not installed.' },
  { state: 'not-set-up' },
  { state: 'checking' },
  { state: 'on' },
  { state: 'off' },
]
</script>

<template>
  <Story
    title="Menu Icon Item (with Status)"
    group="menu"
  >
    <template #controls>
      <ThemeColorsHueControl />
    </template>

    <Variant
      id="global"
      title="IconItem"
    >
      <IconStatusItem
        title="Title"
        description="Description"
        icon=" i-lucide:ghost"
        to="/"
        :configured="false"
        class="font-sans"
      />
    </Variant>

    <Variant
      id="global-configured"
      title="IconItem"
    >
      <IconStatusItem
        title="Title"
        description="Description"
        icon=" i-lucide:ghost"
        to="/"
        :configured="true"
        class="font-sans"
      />
    </Variant>

    <Variant
      id="global-hover"
      title="IconItem"
    >
      <IconStatusItem
        title="Title"
        description="Description"
        icon=" i-lucide:ghost"
        to="/"
        :configured="false"
        class="_hover font-sans"
      />
    </Variant>

    <Variant
      id="global-hover-configured"
      title="IconItem"
    >
      <IconStatusItem
        title="Title"
        description="Description"
        icon=" i-lucide:ghost"
        to="/"
        :configured="true"
        class="_hover font-sans"
      />
    </Variant>

    <Variant
      id="statuses"
      title="Statuses"
    >
      <div :class="['grid grid-cols-2 gap-2']">
        <IconStatusItem
          v-for="status in statuses"
          :key="status.state"
          title="Hearing"
          description="Description"
          icon="i-solar:microphone-3-bold-duotone"
          selection="Provider · model-name"
          to="/"
          :status="status"
          class="font-sans"
        />
      </div>
    </Variant>
  </Story>
</template>
