import type { Metadata } from "next";
import { PageTransition } from "@/components/page-transition";
import { TableJoinScreen } from "@/components/table-join";

// A table's card (DAN-130): never in search results.
export const metadata: Metadata = { title: "Your table", robots: { index: false, follow: false } };

export default function TablePage() {
  return (
    <PageTransition>
      <TableJoinScreen />
    </PageTransition>
  );
}
