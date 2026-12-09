"use client";

import { useEffect, useRef, useState } from "react";
import { photoUrl } from "@/lib/api";
import { firstChoices, MAX_QTY } from "@/lib/basket";
import { carried, ownLabels } from "@/lib/constraints";
import { amountLabel, formatPence, plusPence } from "@/lib/format";
import { ALLERGEN_KEY, useI18n } from "@/lib/i18n";
import { refs, secondaryZh, useMenuNames } from "@/lib/menu-languages";
import type { Addon, Menu, MenuItem } from "@/lib/types";
import { prefersStill } from "@/lib/use-media";
import { useConstraintGroups } from "@/lib/use-shop";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Button, CloseIcon, IconButton, MinusIcon, Notice, PlusIcon } from "./ui";

/**
 * An item, up close (DAN-100): its picture large, what it is and what it
 * contains, and how it is taken. One of each "choose one" group, any of each
 * "choose any" group, and the shop's extras for it; each choice says what it
 * adds to the price and the allergens it brings, before it is chosen. A
 * required extra is shown as included: the shop always applies it.
 *
 * It rises from the bottom on a phone and sits in the middle on a wider
 * screen, and leaves the way it came (DAN-114). The price is said once, on
 * the button: the item with its choices, times how many. What extras come
 * to, and the bill, are the shop's to work out at the checkout.
 */
export function DishChooser({
  item,
  menu,
  dishAddons,
  canAdd = true,
  onAdd,
  onClose,
}: {
  item: MenuItem;
  menu?: Menu;
  /** The shop's extras for this item, for online orders. */
  dishAddons: Addon[];
  /** False for an item sold out, or a shop not taking orders now: it can be looked at, not added. */
  canAdd?: boolean;
  onAdd: (choice: { options: string[]; addons: string[]; qty: number }) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<string[]>(() => firstChoices(item));
  // The ones the shop ticks to begin with. A required one is not the customer's to tick.
  const [addons, setAddons] = useState<string[]>(() => dishAddons.filter((addon) => addon.auto && !addon.required).map((addon) => addon.id));
  const [qty, setQty] = useState(1);
  const [photoFailed, setPhotoFailed] = useState(false);
  // Whether the sheet is open yet. The price on the button rolls only from then on: a roll measures
  // its text when it first appears, and in a dialog not yet open there is nothing to measure, so the
  // price would be drawn 0 wide until it changed (seen in production, where effects run once).
  const [opened, setOpened] = useState(false);
  const groups = item.options ?? [];

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    const frame = window.requestAnimationFrame(() => setOpened(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  /** Closes the sheet the way it came: it slides away, and then the dialog closes, which tells the menu. */
  const leave = () => {
    const el = dialog.current;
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
    el.addEventListener("animationend", ended);
    // Should the animation not run, it still closes.
    timer = window.setTimeout(done, 400);
  };

  const pick = (groupId: string, choiceId: string, one: boolean) => {
    const group = groups.find((entry) => entry.id === groupId);
    if (!group) return;
    const others = options.filter((id) => !group.choices.some((choice) => choice.id === id));
    if (one) return setOptions([...others, choiceId]);
    setOptions(options.includes(choiceId) ? options.filter((id) => id !== choiceId) : [...options, choiceId]);
  };
  const unit = item.pricePence + groups.flatMap((group) => group.choices).reduce((sum, choice) => sum + (options.includes(choice.id) ? choice.pricePence : 0), 0);
  // In the language the guest reads (DAN-137), where the shop published one.
  const named = useMenuNames();
  const shown = named(item.nameEn, item.nameZh, refs.item(item.id));
  const name = shown.primary;
  const photo = photoFailed ? null : photoUrl(item.photo, "large");
  const parts = (menu?.items ?? []).filter((entry) => item.includes.some((include) => include.number === entry.number));
  const choice = "flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border border-rule bg-card px-3.5 py-2.5 transition-colors duration-150 has-checked:border-accent has-checked:bg-accent-tint has-disabled:cursor-default";

  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-label={`${item.number} ${name}`}
      onClose={onClose}
      onCancel={(event) => {
        // Escape, or the phone's back gesture: the same way out as the close button.
        event.preventDefault();
        leave();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) leave();
      }}
      data-testid="dish-chooser"
    >
      <form
        method="dialog"
        className="flex max-h-[calc(100dvh-2.5rem)] flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canAdd) return leave();
          onAdd({ options, addons, qty });
          leave();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {/* A photo gets the room a picture needs; without one, a band in the shop's colour, so the choices come sooner. */}
          <div className={`relative overflow-hidden bg-accent-tint ${photo ? "aspect-[16/10]" : "h-32"}`}>
            {photo ? (
              <>
                {/* The same picture, soft and wide, behind it: a small photo sits in it rather than being stretched to the edges. */}
                {/* eslint-disable-next-line @next/next/no-img-element -- decoration of the photo below */}
                <img src={photo} alt="" aria-hidden className="absolute inset-0 size-full scale-125 object-cover opacity-80 blur-2xl" />
                {/* eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already */}
                <img src={photo} alt={name} className="arrive relative mx-auto h-full w-auto max-w-[92%] object-cover sm:rounded-none" onError={() => setPhotoFailed(true)} />
              </>
            ) : (
              <span aria-hidden className="grid size-full place-items-center bg-gradient-to-br from-accent to-accent-deep font-display text-6xl font-extrabold text-on-accent/40">
                {item.number}
              </span>
            )}
            <span aria-hidden className="absolute top-2.5 left-1/2 h-1.5 w-11 -translate-x-1/2 rounded-full bg-card sm:hidden" />
            <button
              type="button"
              aria-label={t("close")}
              className="press absolute top-3 right-3 grid size-control cursor-pointer place-items-center rounded-full bg-card text-ink shadow-knob"
              onClick={leave}
            >
              <CloseIcon />
            </button>
          </div>

          <div className="space-y-5 px-5 pt-4 pb-5">
            <div>
              <p className="flex items-center gap-2">
                <span className="rounded-full bg-accent-tint px-2.5 py-0.5 font-display text-sm text-accent-ink">{item.number}</span>
                {item.soldOut ? <span className="rounded-full bg-paper-deep px-2.5 py-0.5 type-tag text-ink-soft">{t("soldOut")}</span> : null}
              </p>
              <h2 className="mt-2 font-display text-[1.75rem] leading-[1.05] font-extrabold tracking-[-0.02em]" lang={shown.lang}>
                {name}
              </h2>
              {shown.secondary ? <p className={`mt-0.5 ${secondaryZh(shown)} text-lg text-ink-soft`}>{shown.secondary}</p> : null}
              {item.descriptionEn ? <p className="mt-2 type-lede text-ink-soft">{item.descriptionEn}</p> : null}
              {parts.length ? (
                <p className="mt-2 type-hint text-ink-soft">
                  {t("setIncludes")}: {parts.map((part) => named(part.nameEn, part.nameZh, refs.item(part.id)).primary).join(", ")}
                </p>
              ) : null}
            </div>

            <div data-testid="chooser-allergens">
              <p className="type-label text-ink-soft">{t("allergens")}</p>
              {item.allergens.length ? (
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {item.allergens.map((allergen) => (
                    <li key={allergen} className="rounded-full border border-rule bg-card px-2.5 py-1 text-sm">
                      {t(ALLERGEN_KEY[allergen])}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 type-hint text-ink-soft">{t("noAllergens")}</p>
              )}
              {ownLabels(carried(item), constraintGroups, locale).map((group) => (
                <p key={group.id} className="mt-2 text-xs tracking-wide text-accent-ink uppercase">
                  {group.name}: {group.names.join(" · ")}
                </p>
              ))}
            </div>

            {groups.map((group) => {
              const groupName = named(group.nameEn, group.nameZh, refs.option(item.id, group.id));
              return (
              <fieldset key={group.id} data-testid={`group-${group.id}`} disabled={!canAdd}>
                <legend className="flex w-full items-baseline justify-between gap-2">
                  <span className="type-sub">
                    <span lang={groupName.lang}>{groupName.primary}</span>
                    {groupName.secondary ? <span className={`ml-2 ${secondaryZh(groupName)} text-sm font-normal text-ink-soft`}>{groupName.secondary}</span> : null}
                  </span>
                  <span className="rounded-full bg-paper-deep/70 px-2 py-0.5 type-label text-ink-soft">{t(group.kind === "one" ? "chooseOne" : "chooseAny")}</span>
                </legend>
                {/* Side by side where they fit (two on a phone, three on a wide sheet), one to a row on a narrow phone. */}
                <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
                  {group.choices.map((option) => {
                    const optionName = named(option.nameEn, option.nameZh, refs.choice(item.id, group.id, option.id));
                    return (
                    <label key={option.id} className={choice}>
                      <input
                        type={group.kind === "one" ? "radio" : "checkbox"}
                        name={`${item.id}-${group.id}`}
                        className="size-5 shrink-0"
                        checked={options.includes(option.id)}
                        onChange={() => pick(group.id, option.id, group.kind === "one")}
                        data-testid={`choice-${option.id}`}
                      />
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block font-medium" lang={optionName.lang}>
                          {optionName.primary}
                        </span>
                        {optionName.secondary ? <span className={`block ${secondaryZh(optionName)} type-hint text-ink-soft`}>{optionName.secondary}</span> : null}
                        {/* Said before it is chosen: a choice can bring an allergen the item does not have. */}
                        {option.allergens.length > 0 ? (
                          <span className="mt-0.5 block text-xs tracking-wide text-ink-soft uppercase" data-testid={`choice-allergens-${option.id}`}>
                            {t("allergens")}: {option.allergens.map((allergen) => t(ALLERGEN_KEY[allergen])).join(" · ")}
                          </span>
                        ) : null}
                        {ownLabels(carried(option), constraintGroups, locale).map((carriedGroup) => (
                          <span key={carriedGroup.id} className="mt-0.5 block text-xs tracking-wide text-accent-ink uppercase" data-testid={`choice-constraints-${option.id}`}>
                            {carriedGroup.name}: {carriedGroup.names.join(" · ")}
                          </span>
                        ))}
                        {/* What it adds, under its name, so two side by side never squeeze it. */}
                        {option.pricePence !== 0 ? <span className="mt-0.5 block font-display text-sm text-accent-ink">{plusPence(option.pricePence)}</span> : null}
                      </span>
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
                <div className="mt-2 grid gap-2">
                  {dishAddons.map((addon) => {
                    const addonName = named(addon.nameEn, addon.nameZh, refs.addon(addon.id));
                    return (
                    <label key={addon.id} className={choice}>
                      <input
                        type="checkbox"
                        className="size-5 shrink-0"
                        checked={addon.required || addons.includes(addon.id)}
                        disabled={addon.required}
                        onChange={() => setAddons(addons.includes(addon.id) ? addons.filter((id) => id !== addon.id) : [...addons, addon.id])}
                        data-testid={`addon-${addon.id}`}
                      />
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block font-medium" lang={addonName.lang}>
                          {addonName.primary}
                        </span>
                        {addonName.secondary ? <span className={`block ${secondaryZh(addonName)} type-hint text-ink-soft`}>{addonName.secondary}</span> : null}
                        {addon.required ? <span className="block type-hint text-ink-soft">{t("included")}</span> : null}
                      </span>
                      <span className="shrink-0 font-display text-sm text-ink-soft">{amountLabel(addon)}</span>
                    </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
          </div>
        </div>

        <div className="border-t border-rule bg-paper px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          {canAdd ? (
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1 rounded-full border border-rule bg-card p-1">
                <IconButton label={t("remove")} className="size-10 border-0 bg-paper-deep/60" disabled={qty <= 1} onClick={() => setQty(Math.max(1, qty - 1))}>
                  <MinusIcon />
                </IconButton>
                <span className="w-8 text-center font-display text-xl tabular-nums" aria-live="polite" data-testid="chooser-qty">
                  {qty}
                </span>
                <IconButton label={t("add")} disabled={qty >= MAX_QTY} className="size-10 border-0 bg-paper-deep/60" onClick={() => setQty(Math.min(MAX_QTY, qty + 1))}>
                  <PlusIcon />
                </IconButton>
              </span>
              <Button type="submit" variant="accent" className="min-h-14 min-w-0 flex-1 justify-between px-5 text-base whitespace-nowrap" data-testid="chooser-add">
                {/* On a narrow phone the short word, so the price is never cut off. */}
                <span className="min-[360px]:hidden">{t("add")}</span>
                <span className="hidden min-[360px]:inline">{t("addToOrder")}</span>
                <span className="tabular-nums" data-testid="chooser-add-price">
                  {opened ? <Roll>{formatPence(unit * qty)}</Roll> : formatPence(unit * qty)}
                </span>
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <Notice className="flex-1">{item.soldOut ? t("soldOut") : t("orderingClosed")}</Notice>
              <Button type="button" variant="line" onClick={leave}>
                {t("close")}
              </Button>
            </div>
          )}
        </div>
      </form>
    </dialog>
  );
}
