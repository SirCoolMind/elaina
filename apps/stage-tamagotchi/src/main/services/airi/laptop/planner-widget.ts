import type { WidgetsWindowManager } from '../../../windows/widgets'

/** Opens the window with the tasks, notes, and reminders. The window reads the list itself. */
export function openPlannerWidget(widgetsManager: WidgetsWindowManager) {
  return widgetsManager.pushWidget({ id: 'planner', componentName: 'planner', componentProps: {}, alwaysOnTop: true, windowSize: { width: 340, height: 460, minWidth: 280, minHeight: 260 } })
}
