import type { MaybeRefOrGetter, Ref } from 'vue'

import { toRef } from '@vueuse/core'
import { computed } from 'vue'

interface HitTestTarget {
  isTransparentAt?: (clientX: number, clientY: number, radius: number, threshold: number) => boolean
}

export function useThreeSceneIsTransparentAtPoint(
  scene: MaybeRefOrGetter<HitTestTarget | undefined>,
  pointX: MaybeRefOrGetter<number>,
  pointY: MaybeRefOrGetter<number>,
  options: { threshold?: number, regionRadius?: number } = {},
): Ref<boolean> {
  const sceneRef = toRef(scene)
  const xRef = toRef(pointX)
  const yRef = toRef(pointY)
  const { threshold = 10, regionRadius = 0 } = options

  return computed(() => sceneRef.value?.isTransparentAt?.(xRef.value, yRef.value, Math.max(0, regionRadius), threshold) ?? true)
}
