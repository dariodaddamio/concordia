import type { EnvironmentId, ThreadId } from "@concordia/contracts";
import type { ClientSettings } from "@concordia/contracts/settings";
import { msg, type Msg } from "gt-react";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";

type NotificationMode = ClientSettings["notificationMode"];
export const NOTIFICATION_MODE_LABELS = {
  off: msg({ context: "notification setting, no notifications or sound" })`Off`,
  notifications: msg("Notifications only"),
  sound: msg("Sound only"),
  "notifications-and-sound": msg("Notifications with sound"),
} satisfies Record<NotificationMode, string | Msg>;

export function hasNotificationSound(mode: NotificationMode) {
  return mode === "sound" || mode === "notifications-and-sound";
}

export function hasDesktopNotifications(mode: NotificationMode) {
  return mode === "notifications" || mode === "notifications-and-sound";
}

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

/** Windows drops toast notifications with the 73-character environment/thread tag. */
export function threadNotificationTag(environmentId: EnvironmentId, threadId: ThreadId): string {
  const key = `${environmentId}:${threadId}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

let originalFavicon: HTMLLinkElement | undefined;
let badgeFavicon: HTMLLinkElement | undefined;

function drawBadge(color: string, textColor: string, count: number): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d");
  if (!context) return null;
  // The dark edge keeps orange apart from the golden icon.
  for (const [fill, edge] of [
    ["#1c1300", 0],
    [color, 3],
  ] as const) {
    context.fillStyle = fill;
    context.beginPath();
    context.arc(32, 32, (count > 0 ? 32 : 25) - edge, 0, Math.PI * 2);
    context.fill();
  }
  if (count > 0) {
    context.fillStyle = textColor;
    context.font = `700 ${count > 9 ? 34 : 46}px "Segoe UI", sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(count > 9 ? "9+" : String(count), 32, 34);
  }
  return canvas.toDataURL("image/png");
}

/** Counts the open notifications on a browser tab. The desktop icon shows `setAppIconStatus`. */
export function setNotificationBadge(count: number) {
  if (window.desktopBridge) return;
  const image = count > 0 ? drawBadge("#e5484d", "white", count) : null;
  if (image) {
    if (!badgeFavicon) {
      originalFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined;
      badgeFavicon = document.createElement("link");
      badgeFavicon.rel = "icon";
      badgeFavicon.type = "image/png";
      badgeFavicon.sizes.value = "64x64";
      originalFavicon?.remove();
      document.head.append(badgeFavicon);
    }
    badgeFavicon.href = image;
  } else if (badgeFavicon) {
    badgeFavicon.remove();
    badgeFavicon = undefined;
    if (originalFavicon) document.head.append(originalFavicon);
    originalFavicon = undefined;
  }
}

export type AppIconStatus =
  | { readonly kind: "waiting"; readonly count: number }
  | { readonly kind: "finished" | "working" | "quiet" };

/** The sidebar's status colors. Only what waits has a number, so color is not the only sign. */
const APP_ICON_COLORS = { waiting: "#f5a623", finished: "#30a46c", working: "#3b82f6" } as const;

export function setAppIconStatus(status: AppIconStatus, label: string) {
  const bridge = window.desktopBridge;
  if (!bridge) return;
  const count = status.kind === "waiting" ? status.count : 0;
  const image =
    status.kind === "quiet" || bridge.getClientPlatform() !== "win32"
      ? null
      : drawBadge(APP_ICON_COLORS[status.kind], "#1c1300", count);
  void bridge.setNotificationBadge({ count, image, label }).catch(() => undefined);
}

export const NOTIFICATION_PROBLEMS = {
  unsupported: msg(
    "Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.",
  ),
  unavailable: msg("Notifications are unavailable in this browser. Sound only is still available."),
  denied: msg(
    "Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.",
  ),
} as const;
export type NotificationProblem = keyof typeof NOTIFICATION_PROBLEMS;

/** Called from a click: prepares the sound and asks for the permission that `mode` needs. */
export async function prepareNotificationMode(
  mode: NotificationMode,
): Promise<NotificationProblem | null> {
  if (hasNotificationSound(mode)) unlockNotificationAudio();
  if (!hasDesktopNotifications(mode)) return null;
  if (typeof Notification === "undefined" || !window.isSecureContext) return "unsupported";
  try {
    return (await Notification.requestPermission()) === "granted" ? null : "denied";
  } catch {
    return "unavailable";
  }
}

/** Shows and plays what `mode` stands for, also while the window has the focus. */
export async function tryNotificationMode(
  mode: NotificationMode,
  text: { readonly title: string; readonly body: string },
): Promise<NotificationProblem | null> {
  const problem = await prepareNotificationMode(mode);
  if (problem !== null) return problem;
  if (hasNotificationSound(mode)) {
    await audioContext?.resume().catch(() => undefined);
    void playNotificationSound("completion", () => true);
  }
  if (!hasDesktopNotifications(mode)) return null;
  try {
    const notification = new Notification(text.title, { body: text.body, silent: true });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
    });
    return null;
  } catch {
    return "unavailable";
  }
}

let audioContext: AudioContext | undefined;
const buffers = new Map<string, Promise<AudioBuffer>>();
/** When each sound's current playback ends, on the audio context's clock. */
const playingUntil = new Map<string, number>();

function loadNotificationBuffer(context: AudioContext, url: string): Promise<AudioBuffer> {
  let buffer = buffers.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .catch((error: unknown) => {
        buffers.delete(url);
        throw error;
      });
    buffers.set(url, buffer);
  }
  return buffer;
}

/** Called from a gesture so browsers allow later background playback. */
export function unlockNotificationAudio() {
  // Firefox's dom.webaudio.enabled=false removes AudioContext.
  if (typeof AudioContext === "undefined") return;
  const firstUnlock = audioContext === undefined;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => undefined);
  if (!firstUnlock) return;
  // Fetch and decode during interaction so the first alert is ready when the thread finishes.
  for (const url of [completionUrl, inputUrl]) {
    void loadNotificationBuffer(audioContext, url).catch(() => undefined);
  }
}

export async function playNotificationSound(
  kind: "completion" | "input",
  shouldPlay: () => boolean,
) {
  if (!audioContext || audioContext.state !== "running") return;
  const context = audioContext;
  const url = kind === "completion" ? completionUrl : inputUrl;
  try {
    const decoded = await loadNotificationBuffer(context, url);
    if (!shouldPlay() || context.state !== "running") return;
    // Coalesce same-sound bursts after decode to avoid clipping; input and completion alerts keep separate slots.
    if (context.currentTime < (playingUntil.get(url) ?? 0)) return;
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    source.start();
    playingUntil.set(url, context.currentTime + decoded.duration);
  } catch {
    // A failed load is retried on the next alert.
  }
}
