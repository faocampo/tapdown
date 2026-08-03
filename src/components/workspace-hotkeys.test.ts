import { describe, expect, it } from "vitest";
import { hasTextEntryFocus, isTextEntryTarget, resolveWorkspaceHotkey } from "./workspace-hotkeys";

function keyEvent(key: string, target: EventTarget | null, options: Partial<KeyboardEvent> = {}) {
  return { key, target, altKey: false, ctrlKey: false, defaultPrevented: false, isComposing: false, metaKey: false, repeat: false, shiftKey: false, ...options } as Pick<KeyboardEvent, "altKey" | "ctrlKey" | "defaultPrevented" | "isComposing" | "key" | "metaKey" | "repeat" | "shiftKey" | "target">;
}

describe("workspace hotkeys", () => {
  it("recognizes the main workspace commands and navigation chord", () => {
    const body = document.body;
    expect(resolveWorkspaceHotkey(keyEvent("c", body), null, 100)).toMatchObject({ command: "create-issue" });
    expect(resolveWorkspaceHotkey(keyEvent("/", body), null, 100)).toMatchObject({ command: "open-search" });
    expect(resolveWorkspaceHotkey(keyEvent("?", body), null, 100)).toMatchObject({ command: "open-shortcut-help" });
    expect(resolveWorkspaceHotkey(keyEvent("k", body, { metaKey: true }), null, 100)).toMatchObject({ command: "open-search" });
    const prefix = resolveWorkspaceHotkey(keyEvent("g", body), null, 100).nextSequence;
    expect(resolveWorkspaceHotkey(keyEvent("i", body), prefix, 200)).toMatchObject({ command: "go-to-issues" });
    expect(resolveWorkspaceHotkey(keyEvent("r", body), prefix, 200)).toMatchObject({ command: "go-to-roadmap" });
  });

  it("does not intercept text entry controls or editable descendants", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div"); editable.setAttribute("contenteditable", "true");
    const editableChild = document.createElement("span"); editable.append(editableChild);
    const textbox = document.createElement("div"); textbox.setAttribute("role", "textbox");
    const searchbox = document.createElement("div"); searchbox.setAttribute("role", "searchbox");
    const combobox = document.createElement("div"); combobox.setAttribute("role", "combobox");
    const spinbutton = document.createElement("div"); spinbutton.setAttribute("role", "spinbutton");
    const multiline = document.createElement("div"); multiline.setAttribute("aria-multiline", "true");
    for (const target of [input, textarea, select, editableChild, textbox, searchbox, combobox, spinbutton, multiline]) {
      expect(isTextEntryTarget(target)).toBe(true);
      expect(resolveWorkspaceHotkey(keyEvent("c", target), null, 100)).toEqual({ nextSequence: null });
      expect(resolveWorkspaceHotkey(keyEvent("k", target, { ctrlKey: true }), null, 100)).toEqual({ nextSequence: null });
    }
  });

  it("uses the focused element even when the event target is a non-editable ancestor", () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();

    expect(hasTextEntryFocus(document.body)).toBe(true);
    expect(resolveWorkspaceHotkey(keyEvent("c", document.body), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("/", document.body), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("k", document.body, { metaKey: true }), null, 100)).toEqual({ nextSequence: null });

    input.remove();
  });

  it("ignores composing, repeated, modified, and expired navigation input", () => {
    const body = document.body;
    expect(resolveWorkspaceHotkey(keyEvent("c", body, { defaultPrevented: true }), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("c", body, { isComposing: true }), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("c", body, { repeat: true }), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("c", body, { altKey: true }), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("C", body, { shiftKey: true }), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("?", body, { shiftKey: true }), null, 100)).toMatchObject({ command: "open-shortcut-help" });
    expect(resolveWorkspaceHotkey(keyEvent("/", body, { shiftKey: true }), null, 100)).toMatchObject({ command: "open-shortcut-help" });
    expect(resolveWorkspaceHotkey(keyEvent("k", body, { ctrlKey: true, shiftKey: true }), null, 100)).toEqual({ nextSequence: null });
    expect(resolveWorkspaceHotkey(keyEvent("i", body), { key: "g", expiresAt: 100 }, 101)).toEqual({ nextSequence: null });
  });

  it("clears a pending navigation chord when an editable surface receives the next key", () => {
    const input = document.createElement("input");
    const prefix = resolveWorkspaceHotkey(keyEvent("g", document.body), null, 100).nextSequence;

    expect(resolveWorkspaceHotkey(keyEvent("i", input), prefix, 200)).toEqual({ nextSequence: null });
  });
});
