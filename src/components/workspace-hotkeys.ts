export type WorkspaceHotkeyCommand = "create-issue" | "open-search" | "go-to-issues" | "go-to-roadmap" | "open-shortcut-help";

export type WorkspaceHotkeySequence = { key: "g"; expiresAt: number } | null;

type KeyboardInput = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "defaultPrevented" | "isComposing" | "key" | "metaKey" | "repeat" | "shiftKey" | "target">;

export type WorkspaceHotkeyResult = { command?: WorkspaceHotkeyCommand; nextSequence: WorkspaceHotkeySequence };

const textEntryRoles = new Set(["combobox", "searchbox", "spinbutton", "textbox"]);
const navigationSequenceWindowMs = 1_000;

export function isTextEntryTarget(target: EventTarget | null) {
  const element = target instanceof Element ? target : null;
  for (let current = element; current; current = current.parentElement) {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(current.tagName)) return true;
    const contentEditable = current.getAttribute("contenteditable")?.toLowerCase();
    if ((current as HTMLElement).isContentEditable || (contentEditable !== undefined && contentEditable !== "false")) return true;
    if (textEntryRoles.has(current.getAttribute("role")?.toLowerCase() ?? "")) return true;
    if (current.getAttribute("aria-multiline")?.toLowerCase() === "true") return true;
  }
  return false;
}

export function hasTextEntryFocus(
  eventTarget: EventTarget | null,
  activeElement: EventTarget | null = typeof document === "undefined" ? null : document.activeElement,
) {
  return isTextEntryTarget(eventTarget) || isTextEntryTarget(activeElement);
}

export function resolveWorkspaceHotkey(event: KeyboardInput, sequence: WorkspaceHotkeySequence, now = Date.now()): WorkspaceHotkeyResult {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || hasTextEntryFocus(event.target)) return { nextSequence: null };

  const key = event.key.toLowerCase();
  const hasCommandModifier = event.metaKey || event.ctrlKey;
  if (hasCommandModifier) return key === "k" && !event.shiftKey ? { command: "open-search", nextSequence: null } : { nextSequence: null };
  const isShortcutHelpKey = key === "?" || (key === "/" && event.shiftKey);
  if (event.shiftKey && !isShortcutHelpKey) return { nextSequence: null };
  if (sequence && sequence.expiresAt >= now) {
    if (key === "i") return { command: "go-to-issues", nextSequence: null };
    if (key === "r") return { command: "go-to-roadmap", nextSequence: null };
  }
  if (key === "g") return { nextSequence: { key: "g", expiresAt: now + navigationSequenceWindowMs } };
  if (key === "c") return { command: "create-issue", nextSequence: null };
  if (isShortcutHelpKey) return { command: "open-shortcut-help", nextSequence: null };
  if (key === "/") return { command: "open-search", nextSequence: null };
  return { nextSequence: null };
}
