"use client";

import { Fragment } from "react";
import { useI18n } from "@/lib/i18n";
import { DAN_EMAIL, DAN_NOTICE } from "@/lib/site";

/** A link inside a sentence. Its words are as small as the ones around it, and it is 44px tall to the finger all the same. `away`: another website, in a tab of its own, so the order stays as it is. */
export function TextLink({ href, away = false, children, ...props }: { href: string; away?: boolean; children: React.ReactNode } & Record<`data-${string}`, string | undefined>) {
  const { t } = useI18n();
  return (
    <a {...props} href={href} {...(away ? { target: "_blank", rel: "noreferrer noopener" } : {})} className="relative inline-block font-medium text-ink underline underline-offset-4 after:absolute after:-inset-x-1 after:-inset-y-3">
      {children}
      {away ? <span className="sr-only">{` (${t("demoNewTab")})`}</span> : null}
    </a>
  );
}

/** Dan's notice on personal information, at a customer's part or, in a demo, at a visitor's. */
export function NoticeLink({ demo = false }: { demo?: boolean }) {
  const { t } = useI18n();
  return (
    <TextLink href={`${DAN_NOTICE}#${demo ? "demo" : "order"}`} away data-testid="notice-link">
      {t(demo ? "demoDetailsHow" : "detailsUseHow")}
    </TextLink>
  );
}

export const EmailDan = () => <TextLink href={`mailto:${DAN_EMAIL}`}>{DAN_EMAIL}</TextLink>;

export const CallNumber = ({ phone }: { phone: string }) => <TextLink href={`tel:${phone.replace(/\s/g, "")}`}>{phone}</TextLink>;

/** A sentence with links in it: each mark, "{phone}", gives way to what it stands for, wherever the language puts it.
 * A link is a box in the line, and a line may end after it: the stop or comma that follows is held to it, or it stood alone on the next line (DAN-301). */
export function Filled({ words, parts }: { words: string; parts: Record<string, React.ReactNode> }) {
  return words.split(/(\{\w+\}[.,;:?!。，、；：？！]*)/).map((piece, at) => {
    const [, mark, stop] = /^\{(\w+)\}(.*)$/.exec(piece) ?? [];
    if (mark === undefined || parts[mark] === undefined) return <Fragment key={at}>{piece}</Fragment>;
    return stop ? (
      <span key={at} className="whitespace-nowrap">
        {parts[mark]}
        {stop}
      </span>
    ) : (
      <Fragment key={at}>{parts[mark]}</Fragment>
    );
  });
}
