"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FailedAlone, FailedPage } from "@/components/failed-page";
import { ShopFrame } from "@/components/shop-frame";
import { useShop } from "@/lib/use-shop";

/** A page that failed (DAN-276), in the shop's own frame once the shop is had. */
export default function PageError({ retry }: { retry: () => void }) {
  const router = useRouter();
  // What the router fetched ahead (the bill fetches the order's page) stays marked as failed where one of its files did
  // not arrive, and the next press on the way to the order would show this again. Asked afresh, once the site answers, it
  // drops all that; this page stays up. Not with no line: the browser's own page would take its place.
  useEffect(() => {
    void fetch(window.location.href, { method: "HEAD", cache: "no-store" })
      .then((answer) => {
        if (answer.ok) router.refresh();
      })
      .catch(() => undefined);
  }, [router]);
  // The frame shows a screen only with the shop. Without it the words stand alone, never lost behind "the shop could not be reached".
  if (useShop().status !== "ready") return <FailedAlone again={retry} />;
  return <ShopFrame page="pageFailedTitle">{() => <FailedPage again={retry} />}</ShopFrame>;
}
