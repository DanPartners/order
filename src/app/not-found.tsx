"use client";

import Link from "next/link";
import { useSitePath } from "@/lib/use-site-path";

export default function NotFound() {
  const path = useSitePath();
  return (
    <main id="main" className="mx-auto flex min-h-[60dvh] max-w-form flex-col justify-center px-5">
      <h1 className="type-page max-md:text-4xl">Not on the menu</h1>
      <p className="mt-3 type-lede text-ink-soft">That page is not part of this shop&apos;s ordering site.</p>
      <Link href={path("/")} prefetch={false} className="mt-6 inline-flex min-h-control items-center font-display text-accent-ink underline">
        Back to the menu
      </Link>
    </main>
  );
}
