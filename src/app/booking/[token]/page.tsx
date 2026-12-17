import type { Metadata } from "next";
import { BookingStatusScreen } from "@/components/booking-status";
import { PageTransition } from "@/components/page-transition";

// A private link, as an order's: never in search results.
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false } };

export default function BookingPage() {
  return (
    <PageTransition>
      <BookingStatusScreen />
    </PageTransition>
  );
}
