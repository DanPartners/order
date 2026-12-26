import type { KeyboardEvent } from "react";

/**
 * A field of the last step (DAN-263). Only the button there sends the order, so
 * the phone's key says "done", and return puts the keyboard away. While
 * characters are being composed (Chinese) return only accepts them.
 */
export const doneField = {
  enterKeyHint: "done" as const,
  onKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // The form would send otherwise.
    event.preventDefault();
    // Safari gives the return that accepted the characters after composing is over, as 229: the customer is still typing.
    if (event.keyCode !== 229) event.currentTarget.blur();
  },
};
