import { useEffect, useRef, type RefObject } from "react";

const focusableSelector = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function focusableElements(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>(focusableSelector)].filter((element) => element.getAttribute("aria-hidden") !== "true");
}

export function trapDialogFocus(event: KeyboardEvent, container: HTMLElement) {
  if (event.key !== "Tab") return false;
  const focusable = focusableElements(container);
  if (!focusable.length) return false;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); return true; }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); return true; }
  return false;
}

export function useDialogFocus<T extends HTMLElement>(initialFocus: RefObject<HTMLElement | null>) {
  const dialogRef = useRef<T | null>(null);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    (initialFocus.current ?? (dialog ? focusableElements(dialog)[0] : null))?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (dialog) trapDialogFocus(event, dialog); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [initialFocus]);
  return dialogRef;
}
