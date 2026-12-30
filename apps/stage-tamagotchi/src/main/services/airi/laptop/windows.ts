import { array, boolean, nullable, number, object, parse, string } from 'valibot'

import { queryPowerShell } from './vitals'

const windowSchema = object({ handle: string(), pid: number(), process: string(), app: nullable(string()), title: string(), front: boolean(), onTop: boolean(), width: number(), height: number() })

/** One visible window. `front` is the window that gets the keys. `onTop` stays above the others, for example an overlay. */
export interface OpenWindow {
  /** The number of the window, as `desktopCapturer` writes it. */
  handle: string
  pid: number
  process: string
  /** The name that the program gives itself, for example "Google Chrome". */
  app: string | null
  title: string
  front: boolean
  onTop: boolean
  /** The size in pixels of the display, also with a display scale. */
  width: number
  height: number
}

const LIST_WINDOWS = `Add-Type 'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class ElainaWindows {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] struct Box { public int left, top, right, bottom; }
  // The usual size of a window is wrong here on a display with a scale. This one has the pixels of the display.
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int i, out Box b, int n);
  public class Item { public string handle; public uint pid; public string title; public bool front; public bool onTop; public int width; public int height; }
  public static List<Item> All() {
    var items = new List<Item>(); var front = GetForegroundWindow();
    EnumWindows((w, l) => {
      var s = new StringBuilder(300); GetWindowText(w, s, 300);
      if (IsWindowVisible(w) && !IsIconic(w) && s.Length > 0) { uint p; GetWindowThreadProcessId(w, out p); Box b; DwmGetWindowAttribute(w, 9, out b, 16); items.Add(new Item { handle = w.ToInt64().ToString(), pid = p, title = s.ToString(), front = w == front, onTop = (GetWindowLong(w, -20) & 8) != 0, width = b.right - b.left, height = b.bottom - b.top }); }
      return true;
    }, IntPtr.Zero);
    return items;
  }
}'; [ElainaWindows]::All() | ForEach-Object { $p = Get-Process -Id $_.pid -ErrorAction SilentlyContinue; [pscustomobject]@{ handle = $_.handle; pid = $_.pid; process = [string]$p.ProcessName; app = $p.Description; title = $_.title; front = $_.front; onTop = $_.onTop; width = $_.width; height = $_.height } }`

/** Lists the visible windows, the highest one first. A minimized window is not in the list. */
export async function readWindows(): Promise<OpenWindow[]> {
  return parse(array(windowSchema), await queryPowerShell(LIST_WINDOWS))
}

/**
 * Finds the window that the user works in.
 *
 * The user talks to the character in a window of this app, so the windows of `ownPid` do not count. Then the highest
 * window under the overlays is the one that the user used before.
 */
export function findActiveWindow(windows: OpenWindow[], ownPid: number): OpenWindow | undefined {
  const others = windows.filter(({ pid }) => pid !== ownPid)
  return others.find(({ front }) => front) ?? others.find(({ onTop }) => !onTop) ?? others[0]
}

const plain = (text: string | null) => (text ?? '').toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')

/** Finds the highest window of an app by the name that the model wrote. The name of the program counts more than the title. */
export function findAppWindow(windows: OpenWindow[], name: string): OpenWindow | undefined {
  const wanted = plain(name)
  if (!wanted)
    return undefined
  const names = (window: OpenWindow) => [plain(window.app), plain(window.process)].filter(Boolean)
  return windows.find(window => names(window).includes(wanted))
    ?? windows.find(window => names(window).some(text => text.includes(wanted)))
    ?? windows.find(window => plain(window.title).includes(wanted))
    // "VS Code" is the process "Code", and "File Explorer" is the process "explorer".
    ?? windows.find(window => names(window).some(text => text.length > 3 && wanted.includes(text)))
}
