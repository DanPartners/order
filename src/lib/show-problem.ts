import { prefersStill } from "./use-media";

/**
 * A form that was sent with something missing or wrong takes the customer to
 * the first of it (DAN-303): what is said of it is brought into view, as the
 * button that was pressed may be a screen away, and the field it is said of
 * (the one its words are tied to, by `aria-describedby`) has the keyboard.
 *
 * Passed over: a promo code that was refused, which stops nothing, and a
 * message that is closing, as that is put right. Nor is Stripe's form not
 * loading (DAN-242) what is missing from an order paid another way.
 * `whole`: what is brought up in place of the message alone.
 */
export function showProblem(form: HTMLElement | null, whole?: string) {
  window.setTimeout(() => {
    const alerts = [...(form?.querySelectorAll<HTMLElement>('[role="alert"]') ?? [])];
    const first = alerts.find((alert) => alert.id !== "promo-code-error" && !alert.closest(".ss-collapse:not([data-open]), [data-testid='stripe-failed']"));
    if (!first) return;
    const show = () => ((whole && first.closest(whole)) || first).scrollIntoView({ block: "center", behavior: prefersStill() ? "auto" : "smooth" });
    show();
    // Pressed while "Your details" was still opening, the page was not yet long enough to bring it up: again once it is.
    window.setTimeout(show, 480);
    const field = first.id ? form?.querySelector<HTMLElement>(`[aria-describedby~="${CSS.escape(first.id)}"]`) : null;
    const control = field?.matches("fieldset") ? field.querySelector<HTMLElement>("input:checked, input, button") : field;
    control?.focus({ preventScroll: true });
  }, 60);
}
