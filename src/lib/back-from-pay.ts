import { stepNamed } from "./checkout-steps";
import { entryNow, goBackOver, goingBackItself, onceArrived } from "./history-back";

/**
 * The phone's Back on the last step, while the order there waits for its
 * payment or is being paid (DAN-211, text 05). The step before is not to be
 * gone to as things are: that would leave the order waiting, and only rename
 * the history's entries. So the browser is taken forward to the paying entry
 * again, and `pressed` says that Back was asked for. Forward, not a new entry:
 * what was before the last step stays as it was, and a browser cannot pass
 * over it. Returns how to stop.
 */
export function watchBackFromPay(pressed: () => void): () => void {
  const paying = () => stepNamed(window.location.hash.slice(1)) === "pay";
  let payAt = entryNow().danBill;
  const popped = () => {
    // Putting the bill down, or on the way back to the ways to pay: not a press. Off the last step that way, no later Back is.
    if (goingBackItself()) {
      if (!paying()) payAt = undefined;
      return;
    }
    if (paying()) {
      payAt = entryNow().danBill;
      return;
    }
    // A link within the page ("skip to the content"), which the browser says the same way.
    const name = window.location.hash.slice(1);
    if (name !== "" && stepNamed(name) === null) return;
    // As far as was gone back: one entry, or more from the browser's list of them. The menu's own entry counts as none.
    onceArrived(() => {
      if (!paying() && payAt) goBackOver((entryNow().danBill ?? 0) - payAt);
    });
    pressed();
  };
  window.addEventListener("popstate", popped);
  return () => window.removeEventListener("popstate", popped);
}
