"use client";

import { useEffect, useRef, useState } from "react";
import { photoUrl } from "@/lib/api";
import { allergenState, bringsSomething, canAddAllergens, choicesNow, firstChoices, notFilled, onLabels, unitWithExtras, withParts, offSale, type Room } from "@/lib/basket";
import { carried, carriedBy, ownLabels } from "@/lib/constraints";
import { amountLabel, formatPence, labelled, plusPence } from "@/lib/format";
import { growFrom, shrinkInto } from "@/lib/grow";
import { closed, opened as backCloses } from "@/lib/history-back";
import { allergenName, useI18n } from "@/lib/i18n";
import { refs, secondaryZh, useMenuNames } from "@/lib/menu-languages";
import type { Addon, Menu, MenuItem, OptionChoice } from "@/lib/types";
import { prefersStill } from "@/lib/use-media";
import { useConstraintGroups, useSellsFood } from "@/lib/use-shop";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Figure } from "./rolling";
import { Button, CloseIcon, MinusIcon, Notice, PlusIcon, QtyButton } from "./ui";

/** Closes the sheet the way it came: it slides away, or back into the card it opened from, and then the dialog closes, which tells the menu. */
function leave(el: HTMLDialogElement | null, from: Element | null) {
  if (!el || !el.open || el.dataset.closing) return;
  if (prefersStill()) return el.close();
  el.dataset.closing = "true";
  let timer = 0;
  const done = () => {
    window.clearTimeout(timer);
    el.removeEventListener("animationend", ended);
    if (el.open) el.close();
  };
  const ended = (event: AnimationEvent) => {
    if (event.target === el) done();
  };
  const shrinking = shrinkInto(el, el.firstElementChild as HTMLElement, from);
  if (shrinking) shrinking.addEventListener("finish", done);
  else el.addEventListener("animationend", ended);
  // Should the animation not run, it still closes.
  timer = window.setTimeout(done, 400);
}

/**
 * What a choice or an extra brings, under its name, before it is taken: it can bring an allergen the item does not have.
 * Money off is no food, and brings nothing (DAN-310).
 */
function Brings({ thing, name, testId }: { thing: OptionChoice | Addon; name: string; testId: "choice" | "addon" }) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  // One that sells only goods does not ask about allergens, and nothing is then said of what is not filled in (DAN-309).
  const asksAllergens = useSellsFood();
  if ("level" in thing && !bringsSomething(thing)) return null;
  const line = "mt-0.5 block text-[0.8125rem] leading-snug";
  return (
    <>
      {thing.allergens?.length ? (
        <span className={`${line} text-ink-soft`} data-testid={`${testId}-allergens-${thing.id}`}>
          {labelled(t("allergens"), thing.allergens.map((allergen) => allergenName(allergen, locale)).join(" · "), locale)}
        </span>
      ) : null}
      {asksAllergens && notFilled(thing) ? (
        <span className={`${line} text-ink-soft`} data-testid={`${testId}-not-filled-${thing.id}`}>
          {t("noneGivenFor").replace("{names}", name)}
        </span>
      ) : null}
      {ownLabels(carried(thing), constraintGroups, locale).map((group) => (
        <span key={group.id} className={`${line} font-medium text-accent-ink`} data-testid={`${testId}-constraints-${thing.id}`}>
          {labelled(group.name, group.names.join(" · "), locale)}
        </span>
      ))}
    </>
  );
}

/**
 * An item, up close (DAN-100): its picture large, what it is and what it
 * contains (a set meal, what its dishes contain too, and how many of each:
 * DAN-211, text 69), and how it is taken. One of each "choose one" group, any of each
 * "choose any" group, and the shop's extras for it; each choice and extra says
 * what it adds to the price and the allergens it brings, before it is chosen. A
 * required extra is shown as included: the shop always applies it.
 *
 * It is the card sheet's item card (RK, 22 Dec 2026, DAN-191): the picture
 * 8px inside it, and the choices of a group side by side on one soft track,
 * where the chosen one is raised. A box to tick is only on what can be taken
 * together. An item with no photo has its number where the picture would be.
 *
 * It rises from the bottom on a phone and sits in the middle on a wider
 * screen, opened out of its card there (DAN-303), and leaves the way it came (DAN-114). The price is said once, on
 * the button: the item with its choices and its extras, ticked and included,
 * times how many (DAN-211, text 30). With an extra that is a percentage the
 * button gives no price: what that comes to is the shop's to work out. The
 * phone's Back closes the sheet, and the customer stays on the menu.
 */
export function DishChooser({
  item,
  menu,
  dishAddons,
  canAdd = true,
  atTable = false,
  phone,
  from = null,
  room,
  onAdd,
  onClose,
}: {
  item: MenuItem;
  menu?: Menu;
  /** The shop's extras for this item, for online orders. */
  dishAddons: Addon[];
  /** False for an item sold out, or a shop not taking orders now: it can be looked at, not added. */
  canAdd?: boolean;
  /** The guest is at a table: whom to ask about allergens is the staff there, not the shop by phone, and the 30 lines are the table's order. */
  atTable?: boolean;
  /** The shop's phone number, or none. */
  phone: string;
  /** What was pressed: on a wide screen the sheet opens out of its card and closes back into it, and it has the keyboard again after. */
  from?: HTMLElement | null;
  /** How many more of the dish taken this way the order takes. */
  room: (choice: { options: string[]; addons: string[] }) => Room;
  onAdd: (choice: { options: string[]; addons: string[]; qty: number }) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh-Hant";
  const constraintGroups = useConstraintGroups();
  const asksAllergens = useSellsFood();
  const dialog = useRef<HTMLDialogElement>(null);
  // What was chosen, of what the menu still offers: the sheet follows the menu the page has (DAN-279).
  const [wanted, setOptions] = useState<string[]>(() => firstChoices(item));
  const options = choicesNow(item, wanted);
  // The ones the shop ticks to begin with. A required one is not the customer's to tick.
  const [ticked, setAddons] = useState<string[]>(() => dishAddons.filter((addon) => addon.auto && !addon.required).map((addon) => addon.id));
  const addons = ticked.filter((id) => dishAddons.some((addon) => addon.id === id));
  const [qty, setQty] = useState(1);
  const [photoFailed, setPhotoFailed] = useState(false);
  // Whether the sheet is open yet. The price on the button rolls only from then on: a roll measures
  // its text when it first appears, and in a dialog not yet open there is nothing to measure, so the
  // price would be drawn 0 wide until it changed (seen in production, where effects run once).
  const [opened, setOpened] = useState(false);
  const groups = item.options ?? [];
  const card = from?.closest("article") ?? from;
  const shut = () => leave(dialog.current, card);
  const back = useRef(shut);
  useEffect(() => {
    back.current = shut;
  });

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) {
      el.showModal();
      growFrom(el, el.firstElementChild as HTMLElement, card);
    }
    const frame = window.requestAnimationFrame(() => setOpened(true));
    return () => window.cancelAnimationFrame(frame);
    // Once: it opens where the card was then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The phone's Back closes it, as its button does (DAN-211, text 30).
  useEffect(() => {
    const el = dialog.current;
    const forget = backCloses("dish", () => back.current());
    // Gone while still open: the page is being left. Gone once shut, a newer sheet may have taken its place before the
    // close was heard of: its entry of the history is gone back over here (DAN-211).
    return () => (el?.open ? forget() : closed("dish"));
  }, []);

  const pick = (groupId: string, choiceId: string, one: boolean) => {
    const group = groups.find((entry) => entry.id === groupId);
    if (!group) return;
    const others = options.filter((id) => !group.choices.some((choice) => choice.id === id));
    if (one) return setOptions([...others, choiceId]);
    setOptions(options.includes(choiceId) ? options.filter((id) => id !== choiceId) : [...options, choiceId]);
  };
  // Held to what the order still takes of the dish taken this way (DAN-211, text 29).
  const { left, full } = room({ options, addons });
  const count = Math.max(1, Math.min(qty, left));
  const limit = full === "order" ? t(atTable ? "errCartFull" : "errBasketFull") : full === "line" || count >= left ? t("lineFull") : null;
  const chosen = item.pricePence + groups.flatMap((group) => group.choices).reduce((sum, choice) => sum + (options.includes(choice.id) ? choice.pricePence : 0), 0);
  // With its extras, as the bill will have it. None where one of them is a percentage.
  const unit = unitWithExtras(chosen, dishAddons, addons);
  // In the language the guest reads (DAN-137), where the shop published one.
  const named = useMenuNames();
  const shown = named(item.nameEn, item.nameZh, refs.item(item.id));
  const name = shown.primary;
  const photo = photoFailed ? null : photoUrl(item.photo, "large");
  // The dishes of a set meal. One taken off the menu is not here, and what it contains is not known.
  const [, ...parts] = withParts(item, menu?.items ?? []);
  const allKnown = item.includes.every((include) => parts.some((part) => part.number === include.number));
  // None of the 14, or not filled in (DAN-211, text 55): each ends with who to ask, a member of staff at a table.
  const { allergens, blank, none } = allergenState(item, menu?.items ?? []);
  const saysAllergens = allergens.length > 0 || (asksAllergens && (blank.length > 0 || allKnown));
  const thenAsk = (sentence: string, ask: "askTraces" | "askAllergens") => `${sentence}${zh ? "" : " "}${atTable ? t("askStaffFirst") : t(ask).replace("{phone}", phone.replaceAll(" ", "\u00a0"))}`;
  const labels = ownLabels(carriedBy(item, menu?.items ?? []), constraintGroups, locale);
  // "2 × Sweet & sour pork" / 「咕嚕肉 ×2」, with no break between the number and its ×. One of a dish has no number.
  const included = (part: MenuItem) => {
    const partName = named(part.nameEn, part.nameZh, refs.item(part.id)).primary;
    const qty = item.includes.reduce((sum, include) => sum + (include.number === part.number ? include.qty : 0), 0);
    if (qty < 2) return partName;
    return zh ? `${partName}\u00a0×${qty}` : `${qty}\u00a0×\u00a0${partName}`;
  };
  const choice = "choice flex min-h-[3.25rem] items-center gap-3 px-3.5 py-2";

  // Sold out, or a set meal short of a dish (DAN-261).
  const off = offSale(item);
  const soldOut = off ? <span className="inline-block rounded-small bg-ink px-3 py-1 type-tag text-paper">{t("soldOut")}</span> : null;

  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-label={`${item.number} ${name}`}
      onClose={() => {
        closed("dish");
        // The browser gives it back by itself, but in Safari, where a pressed button never had it.
        from?.focus({ preventScroll: true });
        onClose();
      }}
      onCancel={(event) => {
        // Escape, or the phone's back gesture: the same way out as the close button.
        event.preventDefault();
        shut();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) shut();
      }}
      data-testid="dish-chooser"
    >
      <form
        method="dialog"
        className="relative flex max-h-[calc(100dvh-2.5rem)] flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canAdd) return shut();
          if (full) return;
          onAdd({ options, addons, qty: count });
          shut();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {/* A photo fills its place, 8px inside the sheet; on a short screen it gives way, so the first choice is in sight. */}
          {photo ? (
            <div className="relative m-2 mb-0 aspect-[5/4] max-h-[44dvh] w-[calc(100%-1rem)] overflow-hidden rounded-tile bg-accent-tint sm:aspect-[16/10]">
              {/* eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already */}
              <img src={photo} alt={name} className={`arrive size-full object-cover ${off ? "opacity-60 grayscale" : ""}`} onError={() => setPhotoFailed(true)} />
              <p className="absolute top-3 left-3 flex items-center gap-1.5">
                <span className="grid h-8 min-w-8 place-items-center rounded-small bg-card px-2.5 font-display text-base tabular-nums text-accent-ink">{item.number}</span>
                {soldOut}
              </p>
            </div>
          ) : null}
          <button
            type="button"
            aria-label={t("close")}
            className={`press absolute top-5 right-5 z-10 grid size-control cursor-pointer place-items-center rounded-full ${photo ? "bg-card text-ink shadow-knob" : "bg-ink text-paper hover:bg-ink-deep"}`}
            onClick={shut}
          >
            <CloseIcon />
          </button>

          <div className="space-y-5 px-5 pt-4 pb-5">
            <div>
              <div className={photo ? "" : "flex items-start gap-4 pt-1 pr-14"}>
                {photo ? null : <span className="grid size-16 shrink-0 place-items-center rounded-tile bg-accent-tint font-display text-[1.75rem] tracking-tight tabular-nums text-accent-tint-ink">{item.number}</span>}
                <div className={photo ? "" : "flex min-h-16 min-w-0 flex-col items-start justify-center"}>
                  <h2 className="font-display text-2xl leading-tight tracking-[-0.02em]" lang={shown.lang}>
                    {name}
                  </h2>
                  {shown.secondary ? <p className={`mt-0.5 ${secondaryZh(shown)} text-lg leading-snug text-ink-soft`}>{shown.secondary}</p> : null}
                  {photo ? null : soldOut ? <p className="mt-2">{soldOut}</p> : null}
                </div>
              </div>
              {item.descriptionEn ? <p className="mt-2 type-lede text-ink-soft">{item.descriptionEn}</p> : null}
              {parts.length ? (
                <p className="mt-2 type-hint text-ink-soft">
                  {t("setIncludes")}
                  {zh ? "：" : ": "}
                  {parts.map(included).join(zh ? "、" : ", ")}
                </p>
              ) : null}
            </div>

            {/* With a dish of a set not known, "No listed allergens" could be untrue: nothing is said of the allergens then. */}
            {saysAllergens || labels.length ? (
              <div data-testid="chooser-allergens">
                {saysAllergens ? (
                  <>
                    <p className="type-label text-ink-soft">{t("allergens")}</p>
                    {allergens.length ? (
                      <ul className="mt-1.5 flex flex-wrap gap-1.5">
                        {allergens.map((allergen) => (
                          <li key={allergen} className="rounded-small bg-tint-2 px-3 py-1 text-[0.9375rem]">
                            {allergenName(allergen, locale)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {blank.length ? (
                      // A set meal names its blank dishes beside what the others list.
                      <p className={allergens.length ? "mt-1.5" : "mt-0.5"} data-testid="chooser-not-filled">
                        {thenAsk(item.includes.length ? t("noneGivenFor").replace("{names}", blank.map((part) => named(part.nameEn, part.nameZh, refs.item(part.id)).primary).join(zh ? "、" : ", ")) : t("notFilled"), "askAllergens")}
                      </p>
                    ) : none ? (
                      <p className="mt-0.5" data-testid="chooser-none">
                        {thenAsk(t("noneOf14"), "askTraces")}
                      </p>
                    ) : allergens.length ? null : (
                      <p className="mt-0.5">{t("noAllergens")}</p>
                    )}
                    {asksAllergens && !blank.length && canAddAllergens(item, dishAddons, allergens) ? (
                      <p className="mt-1.5 font-medium" data-testid="chooser-can-add">
                        {t("choicesCanAdd")}
                      </p>
                    ) : null}
                  </>
                ) : null}
                {labels.map((group) => (
                  <p key={group.id} className="mt-2 type-hint font-medium text-accent-ink">
                    {labelled(group.name, group.names.join(" · "), locale)}
                  </p>
                ))}
              </div>
            ) : null}

            {/* What is sold ready packed: the words on its label, which a customer has a right to before ordering (DAN-311). In a set, each under its own name. */}
            {onLabels(item, menu?.items ?? []).map(({ item: packed, text }) => (
              <div key={packed.id} data-testid="chooser-label">
                <p className="type-label text-ink-soft">{packed === item ? t("onLabel") : labelled(t("onLabel"), named(packed.nameEn, packed.nameZh, refs.item(packed.id)).primary, locale)}</p>
                <p className="mt-1 whitespace-pre-line wrap-anywhere">{text}</p>
              </div>
            ))}

            {groups.map((group) => {
              const groupName = named(group.nameEn, group.nameZh, refs.option(item.id, group.id));
              return (
              <fieldset key={group.id} data-testid={`group-${group.id}`} disabled={!canAdd}>
                <legend className="flex w-full items-baseline justify-between gap-2">
                  <span className="type-sub">
                    <span lang={groupName.lang}>{groupName.primary}</span>
                    {groupName.secondary ? <span className={`ml-2 ${secondaryZh(groupName)} text-sm font-normal text-ink-soft`}>{groupName.secondary}</span> : null}
                  </span>
                  <span className="shrink-0 type-hint text-ink-soft">{t(group.kind === "one" ? "chooseOne" : "chooseAny")}</span>
                </legend>
                {/* Side by side where they fit (two on a phone, three on a wide sheet), one to a row on a narrow phone. */}
                <div className="mt-2 grid choice-track grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-1">
                  {group.choices.map((option) => {
                    const optionName = named(option.nameEn, option.nameZh, refs.choice(item.id, group.id, option.id));
                    return (
                    <label key={option.id} className={choice}>
                      <span className={`min-w-0 flex-1 leading-tight ${group.kind === "one" && group.choices.length < 4 ? "text-center" : ""}`}>
                        <span className="block font-medium" lang={optionName.lang}>
                          {optionName.primary}
                        </span>
                        {optionName.secondary ? <span className={`block ${secondaryZh(optionName)} type-hint text-ink-soft`}>{optionName.secondary}</span> : null}
                        <Brings thing={option} name={optionName.primary} testId="choice" />
                        {/* What it adds, under its name, so two side by side never squeeze it. */}
                        {option.pricePence !== 0 ? <span className="mt-0.5 block font-display text-[0.9375rem] tabular-nums">{plusPence(option.pricePence)}</span> : null}
                      </span>
                      <input
                        type={group.kind === "one" ? "radio" : "checkbox"}
                        name={`${item.id}-${group.id}`}
                        className={group.kind === "one" ? "choice-whole" : undefined}
                        checked={options.includes(option.id)}
                        onChange={() => pick(group.id, option.id, group.kind === "one")}
                        data-testid={`choice-${option.id}`}
                      />
                    </label>
                    );
                  })}
                </div>
              </fieldset>
              );
            })}

            {dishAddons.length > 0 ? (
              <fieldset data-testid="chooser-addons" disabled={!canAdd}>
                <legend className="type-sub">{t("addOns")}</legend>
                <div className="mt-2 grid choice-track gap-1">
                  {dishAddons.map((addon) => {
                    const addonName = named(addon.nameEn, addon.nameZh, refs.addon(addon.id));
                    return (
                    <label key={addon.id} className={choice}>
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block font-medium" lang={addonName.lang}>
                          {addonName.primary}
                        </span>
                        {addonName.secondary ? <span className={`block ${secondaryZh(addonName)} type-hint text-ink-soft`}>{addonName.secondary}</span> : null}
                        {addon.required ? <span className="block type-hint text-ink-soft">{t("included")}</span> : null}
                        <Brings thing={addon} name={addonName.primary} testId="addon" />
                      </span>
                      <span className="shrink-0 font-display text-[0.9375rem] tabular-nums">{amountLabel(addon)}</span>
                      <input
                        type="checkbox"
                        checked={addon.required || addons.includes(addon.id)}
                        disabled={addon.required}
                        onChange={() => setAddons(addons.includes(addon.id) ? addons.filter((id) => id !== addon.id) : [...addons, addon.id])}
                        data-testid={`addon-${addon.id}`}
                      />
                    </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
          </div>
        </div>

        <div className="relative bg-card px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-dock">
          {canAdd && limit ? (
            <p className="mb-2 type-hint font-medium text-accent-ink" role="status" data-testid="chooser-limit">
              {limit}
            </p>
          ) : null}
          {canAdd ? (
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <QtyButton label={t("remove")} disabled={count <= 1} onClick={() => setQty(Math.max(1, count - 1))}>
                  <MinusIcon />
                </QtyButton>
                {/* As the price: it rolls once the sheet is open and there is a figure to measure (DAN-303). */}
                <span className="w-8 text-center font-display text-xl tabular-nums">{opened ? <Figure value={String(count)} live testId="chooser-qty" /> : count}</span>
                <QtyButton label={t("add")} tone="accent" disabled={count >= left} onClick={() => setQty(count + 1)}>
                  <PlusIcon />
                </QtyButton>
              </span>
              <Button type="submit" disabled={Boolean(full)} variant="accent" className={`min-w-0 flex-1 text-base whitespace-nowrap ${unit === null ? "" : "justify-between"}`} data-testid="chooser-add">
                {/* On a narrow phone the short word, so the price is never cut off. */}
                <span className="min-[360px]:hidden">{t("add")}</span>
                <span className="hidden min-[360px]:inline">{t("addToOrder")}</span>
                {unit === null ? null : (
                  <span className="tabular-nums" data-testid="chooser-add-price">
                    {opened ? <Roll>{formatPence(unit * count)}</Roll> : formatPence(unit * count)}
                  </span>
                )}
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <Notice className="flex-1">{off ? t("soldOut") : t("orderingClosed")}</Notice>
              <Button type="button" variant="line" onClick={shut}>
                {t("close")}
              </Button>
            </div>
          )}
        </div>
      </form>
    </dialog>
  );
}
