import { extrasFor, unitWithExtras, type BasketLine } from "./basket";
import type { Addon } from "./types";

/**
 * What the dishes kept on this phone come to, for the bill of a shop that takes
 * no orders (DAN-211, text 70). The shop is not asked then, so this is what the
 * page holds: a dish with a percentage on it has no price here, and there is no
 * total where one is missing or the shop has something for the whole bill.
 * `differs`: the list would not come to what is charged, so no total either: a
 * dish kept that it cannot show, or a promo code on the bill the customer saw.
 */
export function keptPrices(lines: BasketLine[], addons: Addon[], differs = false) {
  const each = lines.map((line) => {
    const onDish = extrasFor(line.item, addons);
    const unit = unitWithExtras(line.unitPence, onDish, line.entry.addons);
    // Each extra as what it comes to on the line, money off stopping at nothing as in the price.
    let running = line.unitPence;
    const extras = onDish
      .filter((addon) => addon.required || line.entry.addons.includes(addon.id))
      .map((addon) => {
        if (addon.kind === "percent") return { addon, amountPence: null };
        const before = running;
        running = Math.max(0, running + addon.value);
        return { addon, amountPence: (running - before) * line.qty };
      });
    return { pence: unit === null ? null : unit * line.qty, extras };
  });
  const whole = !differs && !addons.some((addon) => addon.level === "bill") && each.every((line) => line.pence !== null);
  return { each, total: whole ? each.reduce((sum, line) => sum + (line.pence ?? 0), 0) : null };
}
