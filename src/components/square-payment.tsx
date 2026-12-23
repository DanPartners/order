"use client";

import { useEffect, useRef, useState } from "react";
import { paySquareOrder } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { Button, Hint, Notice } from "./ui";
import type { CardState } from "./card-payment";

type SquareCard = { attach: (selector: string) => Promise<void>; tokenize: () => Promise<{ status: string; token?: string; errors?: { message: string }[] }>; destroy?: () => Promise<void> };
type SquarePayments = { card: () => Promise<SquareCard> };
type SquareSdk = { payments: (applicationId: string, locationId: string) => SquarePayments };

declare global {
  interface Window {
    Square?: SquareSdk;
  }
}

function loadSquare(environment: string | null | undefined): Promise<SquareSdk> {
  if (window.Square) return Promise.resolve(window.Square);
  const src = environment === "production" ? "https://web.squarecdn.com/v1/square.js" : "https://sandbox.web.squarecdn.com/v1/square.js";
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener("load", () => (window.Square ? resolve(window.Square) : reject(new Error("Square"))));
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => (window.Square ? resolve(window.Square) : reject(new Error("Square")));
    script.onerror = () => reject(new Error("Square"));
    document.head.appendChild(script);
  });
}

/** Square's card form. Card details go to Square; this site never sees them. */
export function SquarePayment({
  applicationId,
  locationId,
  environment,
  token,
  onPaid,
  formId,
  onState,
}: {
  applicationId: string;
  locationId: string;
  environment?: string | null;
  token: string;
  onPaid: () => void;
  formId?: string;
  onState?: (state: CardState) => void;
}) {
  const { t } = useI18n();
  const cardRef = useRef<SquareCard | null>(null);
  const [ready, setReady] = useState(false);
  const [paying, setPaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadSquare(environment)
      .then(async (sdk) => {
        if (cancelled) return;
        const payments = sdk.payments(applicationId, locationId);
        const card = await payments.card();
        await card.attach("#square-card");
        cardRef.current = card;
        setReady(true);
      })
      .catch(() => setFailed(t("paymentFailed")));
    return () => {
      cancelled = true;
      void cardRef.current?.destroy?.();
    };
  }, [applicationId, locationId, environment, t]);

  useEffect(() => {
    onState?.({ ready, paying });
  }, [ready, paying, onState]);

  async function pay() {
    const card = cardRef.current;
    if (!card) return;
    setPaying(true);
    setFailed(null);
    try {
      const result = await card.tokenize();
      if (result.status !== "OK" || !result.token) {
        setFailed(result.errors?.[0]?.message ?? t("paymentFailed"));
        setPaying(false);
        return;
      }
      await paySquareOrder(token, result.token);
      onPaid();
    } catch {
      setFailed(t("paymentFailed"));
      setPaying(false);
    }
  }

  return (
    <form
      id={formId}
      className="space-y-stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !paying) void pay();
      }}
      data-testid="square-payment"
    >
      <div id="square-card" />
      {!ready ? <Hint>{t("paymentLoading")}</Hint> : null}
      {failed ? <Notice tone="alert">{failed}</Notice> : null}
      {formId ? null : (
        <Button type="submit" variant="accent" className="bill-button w-full text-lg" disabled={!ready} data-testid="pay-button">
          {paying ? t("paying") : t("squarePay")}
        </Button>
      )}
    </form>
  );
}
