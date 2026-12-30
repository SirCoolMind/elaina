<script setup lang="ts">
import type { CharacterView } from '@proj-airi/stage-ui-three'

import type { ControlsMenuAction } from '../../../../shared/eventa'

import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useStopSpeakingButton } from '@proj-airi/stage-layouts/composables/useStopSpeakingButton'
import { useBackdropSurface } from '@proj-airi/stage-ui/composables/backdrop-surface'
import { useCharacterLooksStore } from '@proj-airi/stage-ui/stores/character-looks'
import { useDisplayModelsStore } from '@proj-airi/stage-ui/stores/display-models'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { useSettings, useSettingsStageModel } from '@proj-airi/stage-ui/stores/settings'
import { DropdownMenu, MenuItem, menuItemClasses, MenuRadioItem, MenuSeparator, MenuSwitchItem } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from 'reka-ui'
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  electronAppQuit,
  electronOpenSettings,
  noticeWindowEventa,
} from '../../../../shared/eventa'
import { characterViewRequested, getModelSettingsRuntimeContext } from '../../../../shared/model-settings-runtime'
import { createPlaybackSpeakingReader } from '../../../composables/playback-speaking-reader'
import { useControlsIslandStore } from '../../../stores/controls-island'
import { useWebcamMirrorStore } from '../../../stores/webcam-mirror'

const props = defineProps<{
  /** The menu opens beside the Island, away from the screen corner that the Island docks to. */
  side: 'left' | 'right'
  align: 'start' | 'end'
}>()

const emit = defineEmits<{
  /** The user chose an item that the main window carries out after the menu closes. */
  action: [action: ControlsMenuAction]
  /** The menu content left the page, after its exit animation. */
  closed: []
}>()

/** The open state. The menu window opens it on each request of the main window. */
const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const openSettings = useElectronEventaInvoke(electronOpenSettings)
const quitApp = useElectronEventaInvoke(electronAppQuit)
const requestNotice = useElectronEventaInvoke(noticeWindowEventa.openWindow)

// Character
const cardStore = useAiriCardStore()
const { cards, activeCardId } = storeToRefs(cardStore)
const cardList = computed(() => Array.from(cards.value.entries()).map(([id, card]) => ({ id, name: card.name })))
const activeCardName = computed(() => cards.value.get(activeCardId.value)?.name)
// `activateCard` also saves the choice, selects the default avatar of the character, and applies its module settings.
async function switchCharacter(id: string) {
  if (id === activeCardId.value)
    return
  try {
    await cardStore.activateCard(id)
  }
  catch (error) {
    console.error('Failed to switch the character:', error)
  }
}
const selectedCardId = computed({
  get: () => activeCardId.value,
  set: (id: string) => {
    void switchCharacter(id)
  },
})

// Outfit and hair
const looksStore = useCharacterLooksStore()
const { looks, activeLookId } = storeToRefs(looksStore)
const activeLookName = computed(() => looks.value.find(look => look.id === activeLookId.value)?.name)
const selectedLookId = computed({
  get: () => activeLookId.value ?? '',
  set: (id: string) => {
    looksStore.applyLook(id).catch(error => console.error('Failed to change the outfit and hair:', error))
  },
})
/** Whether the menu lists the sets. A click opens the list, and it stays open until the next click or the next menu. */
const looksExpanded = ref(false)
watch(open, (opened) => {
  if (opened)
    looksExpanded.value = false
})

// The menu window draws no character, so nothing else loads the models that decide which outfits are here.
const displayModelsStore = useDisplayModelsStore()
onMounted(() => displayModelsStore.loadDisplayModelsFromIndexedDB())

const { characterVisible, stageModelRenderer } = storeToRefs(useSettingsStageModel())

// View. The main window draws the character, so it moves the camera.
const views: { id: CharacterView, labelKey: string }[] = [
  { id: 'full', labelKey: 'tamagotchi.stage.controls-island.views.full' },
  { id: 'bust', labelKey: 'tamagotchi.stage.controls-island.views.bust' },
  { id: 'hair', labelKey: 'tamagotchi.stage.controls-island.views.hair' },
]
function showView(view: CharacterView) {
  getModelSettingsRuntimeContext().emit(characterViewRequested, { view }).catch(error => console.error('Failed to change the view of the character:', error))
}

// The main window owns the camera. It turns the switch off again when the camera does not work.
const { enabled: webcamMirror } = storeToRefs(useWebcamMirrorStore())

// Muting also publishes a stop request, so it clears the queued and the playing speech on its way.
// The main window plays the speech, so this window asks it whether the character speaks.
const { speechMuted, toggleSpeechMuted } = useStopSpeakingButton({
  resolveSpeakingState: createPlaybackSpeakingReader(),
})
const characterVoice = computed({
  get: () => !speechMuted.value,
  set: (on: boolean) => {
    if (on === speechMuted.value)
      toggleSpeechMuted()
  },
})

// Window
const { alwaysOnTop } = storeToRefs(useSettings())
const keepOnTop = computed({
  get: () => alwaysOnTop.value,
  set: (on: boolean) => {
    alwaysOnTop.value = on
  },
})

const controlsIslandStore = useControlsIslandStore()
const fadeOnHover = computed({
  get: () => controlsIslandStore.fadeOnHoverEnabled,
  set: on => void setFadeOnHover(on),
})

/** The first time, a notice window explains the fade and asks the user to confirm. */
async function setFadeOnHover(on: boolean) {
  if (on && !controlsIslandStore.dontShowItAgainNoticeFadeOnHover) {
    try {
      const acknowledged = await requestNotice({ id: 'fade-on-hover', route: '/notice/fade-on-hover', type: 'fade-on-hover' })
      if (!acknowledged)
        return
    }
    catch (error) {
      console.error('Failed to open fade-on-hover notice:', error)
      return
    }
  }

  if (on)
    controlsIslandStore.enableFadeOnHover()
  else
    controlsIslandStore.disableFadeOnHover()
}

function openSettingsAt(route: string) {
  openSettings({ route })
}

function quit() {
  quitApp()
}

const subMenuClasses = [
  'z-[10001] min-w-48 rounded-xl border p-1 shadow-lg outline-none backdrop-blur-md',
  'border-neutral-100/80 bg-neutral-100/90 text-neutral-700 dark:border-neutral-800/60 dark:bg-neutral-800/90 dark:text-neutral-100',
  'max-h-[var(--reka-dropdown-menu-content-available-height)] overflow-y-auto',
]

// The open menus float in a transparent window, and the desktop shows through it.
// The menu content roots are not exposed. An element in each slot mounts with its menu and finds the root that paints the fill.
const menuSurfaceAnchor = useTemplateRef<HTMLElement>('menuSurfaceAnchor')
useBackdropSurface(() => menuSurfaceAnchor.value?.closest<HTMLElement>('[role="menu"]'))
// The anchor unmounts with the menu content, which stays until its exit animation ends.
watch(menuSurfaceAnchor, (element, previous) => {
  if (!element && previous)
    emit('closed')
}, { flush: 'post' })
const characterSurfaceAnchor = useTemplateRef<HTMLElement>('characterSurfaceAnchor')
useBackdropSurface(() => characterSurfaceAnchor.value?.closest<HTMLElement>('[role="menu"]'))
</script>

<template>
  <DropdownMenu
    v-model:open="open"
    :side="props.side"
    :align="props.align"
    :side-offset="8"
    variant="blurry"
    :modal="false"
    :content-class="['w-64 max-h-[var(--reka-dropdown-menu-content-available-height)] overflow-y-auto']"
  >
    <template #trigger>
      <slot name="trigger" />
    </template>

    <span ref="menuSurfaceAnchor" aria-hidden="true" :class="['hidden']" />

    <!-- Character -->
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="controls-island-character" :class="menuItemClasses">
        <span :class="['flex-1']">{{ t('tamagotchi.stage.controls-island.character') }}</span>
        <span :class="['max-w-24 truncate text-xs opacity-60']">{{ activeCardName }}</span>
        <span aria-hidden="true" :class="['i-mingcute:right-line size-4 shrink-0 opacity-60']" />
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent :side-offset="6" :collision-padding="8" :class="subMenuClasses">
          <span ref="characterSurfaceAnchor" aria-hidden="true" :class="['hidden']" />
          <DropdownMenuRadioGroup v-model="selectedCardId">
            <MenuRadioItem v-for="card in cardList" :key="card.id" :value="card.id">
              <span :class="['truncate']">{{ card.name }}</span>
            </MenuRadioItem>
          </DropdownMenuRadioGroup>
          <MenuSeparator />
          <MenuItem @select="openSettingsAt('/settings/airi-card')">
            {{ t('tamagotchi.stage.controls-island.manage-characters') }}
          </MenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
    <!--
      The sets open below their row and not in a submenu. A submenu opens under the pointer and closes when the pointer
      leaves it, so the user had to keep the pointer on the list to try the sets.
    -->
    <template v-if="looks.length">
      <MenuItem
        data-testid="controls-island-look"
        :aria-expanded="looksExpanded"
        @select.prevent="looksExpanded = !looksExpanded"
      >
        <span :class="['flex-1']">{{ t('tamagotchi.stage.controls-island.look') }}</span>
        <span :class="['max-w-24 truncate text-xs opacity-60']">{{ activeLookName }}</span>
        <span aria-hidden="true" :class="[looksExpanded ? 'i-mingcute:up-line' : 'i-mingcute:down-line', 'size-4 shrink-0 opacity-60']" />
      </MenuItem>
      <div v-if="looksExpanded" :class="['pl-3']">
        <DropdownMenuRadioGroup v-model="selectedLookId" :aria-label="t('tamagotchi.stage.controls-island.look')">
          <MenuRadioItem v-for="look in looks" :key="look.id" :value="look.id">
            <span :class="['truncate']">{{ look.name }}</span>
          </MenuRadioItem>
        </DropdownMenuRadioGroup>
        <MenuItem @select="openSettingsAt('/settings/models')">
          {{ t('tamagotchi.stage.controls-island.customize-look') }}
        </MenuItem>
      </div>
    </template>
    <!-- Each view also turns her to the front again. The menu stays open, so the user can compare the views. -->
    <DropdownMenuGroup
      v-if="stageModelRenderer === 'vrm' && characterVisible"
      :aria-label="t('tamagotchi.stage.controls-island.views.title')"
      :class="['flex items-center gap-1 py-1 pl-3 pr-1 text-sm text-neutral-700 dark:text-neutral-200']"
    >
      <span aria-hidden="true" :class="['flex-1']">{{ t('tamagotchi.stage.controls-island.views.title') }}</span>
      <DropdownMenuItem
        v-for="view in views"
        :key="view.id"
        :data-testid="`controls-island-view-${view.id}`"
        :class="[
          'cursor-pointer select-none rounded-lg px-2.5 py-1.5 text-xs leading-none outline-none',
          'bg-neutral-500/10 data-[highlighted]:bg-primary-100/80 active:bg-primary-200/80',
          'dark:data-[highlighted]:bg-primary-900/40 dark:active:bg-primary-800/60',
          'transition-colors duration-150 ease-in-out motion-reduce:transition-none',
        ]"
        @select.prevent="showView(view.id)"
      >
        {{ t(view.labelKey) }}
      </DropdownMenuItem>
    </DropdownMenuGroup>
    <MenuSwitchItem v-model="characterVisible" data-testid="controls-island-character-visible">
      {{ t('tamagotchi.stage.controls-island.character-visible') }}
    </MenuSwitchItem>
    <MenuSwitchItem v-model="characterVoice" data-testid="controls-island-character-voice">
      {{ t('tamagotchi.stage.controls-island.character-voice') }}
    </MenuSwitchItem>
    <MenuSwitchItem
      v-if="stageModelRenderer === 'vrm' && characterVisible"
      v-model="webcamMirror"
      data-testid="controls-island-webcam-mirror-switch"
    >
      {{ t('tamagotchi.stage.controls-island.webcam-mirror.title') }}
    </MenuSwitchItem>
    <MenuItem data-testid="controls-island-hearing-controls" @select="emit('action', 'open-hearing')">
      {{ t('tamagotchi.stage.controls-island.microphone-settings') }}
    </MenuItem>
    <MenuSeparator />

    <!-- Window -->
    <MenuSwitchItem v-model="keepOnTop" data-testid="controls-island-keep-on-top">
      {{ t('tamagotchi.stage.controls-island.keep-on-top') }}
    </MenuSwitchItem>
    <MenuSwitchItem v-model="fadeOnHover" data-testid="controls-island-fade-on-hover">
      {{ t('tamagotchi.stage.controls-island.fade-on-hover.title') }}
    </MenuSwitchItem>
    <MenuSeparator />

    <!-- App -->
    <MenuItem data-testid="controls-island-settings" @select="openSettingsAt('/settings')">
      {{ t('tamagotchi.stage.controls-island.settings') }}
    </MenuItem>
    <MenuItem data-testid="controls-island-quit" @select="quit">
      {{ t('tamagotchi.stage.controls-island.quit') }}
    </MenuItem>
  </DropdownMenu>
</template>
