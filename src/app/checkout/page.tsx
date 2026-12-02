import type { Metadata } from "next";
import { CheckoutScreen } from "@/components/checkout";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Your order" };

export default function CheckoutPage() {
  return (
    <PageTransition>
      <CheckoutScreen />
    </PageTransition>
  );
}
