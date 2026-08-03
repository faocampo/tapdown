import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { focusableElements, trapDialogFocus, useDialogFocus } from "./dialog-focus";

function TestDialog() {
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useDialogFocus<HTMLElement>(inputRef);
  return <section ref={dialogRef} role="dialog" aria-modal="true"><button type="button">First</button><input ref={inputRef} aria-label="Dialog input" /><button type="button">Last</button></section>;
}

describe("dialog focus", () => {
  afterEach(() => cleanup());
  it("returns only visible, enabled focusable controls", () => {
    const container = document.createElement("div");
    container.innerHTML = '<button>Available</button><button disabled>Disabled</button><a href="#">Link</a><input aria-hidden="true" />';
    expect(focusableElements(container).map((element) => element.textContent || element.tagName)).toEqual(["Available", "Link"]);
  });

  it("wraps focus at the dialog boundaries", () => {
    const { getByRole, getByLabelText } = render(<TestDialog />);
    const first = getByRole("button", { name: "First" });
    const input = getByLabelText("Dialog input");
    const last = getByRole("button", { name: "Last" });
    expect(input).toHaveFocus();
    last.focus(); fireEvent.keyDown(document, { key: "Tab" }); expect(first).toHaveFocus();
    first.focus(); fireEvent.keyDown(document, { key: "Tab", shiftKey: true }); expect(last).toHaveFocus();
  });

  it("restores focus to the dialog trigger after unmounting", () => {
    const trigger = document.createElement("button"); trigger.textContent = "Open"; document.body.append(trigger); trigger.focus();
    const { unmount, getByLabelText } = render(<TestDialog />);
    expect(getByLabelText("Dialog input")).toHaveFocus();
    unmount(); expect(trigger).toHaveFocus(); trigger.remove();
  });

  it("does not intercept non-tab keys", () => {
    const container = document.createElement("div"); const button = document.createElement("button"); container.append(button); button.focus();
    expect(trapDialogFocus(new KeyboardEvent("keydown", { key: "Enter" }), container)).toBe(false);
  });
});
