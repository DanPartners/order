import type { Metadata } from "next";
import { MenuScreen } from "@/components/menu-screen";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Your order" };

/** The checkout is on the paper bill (DAN-101): this address opens the menu with the bill up, so links to it still work. */
export default function CheckoutPage() {
  return (
    <PageTransition>
      <MenuScreen startOpen />
    </PageTransition>
  );
}
