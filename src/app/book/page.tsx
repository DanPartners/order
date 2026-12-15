import type { Metadata } from "next";
import { BookTableScreen } from "@/components/book-table";
import { PageTransition } from "@/components/page-transition";

export const metadata: Metadata = { title: "Book a table" };

export default function BookPage() {
  return (
    <PageTransition>
      <BookTableScreen />
    </PageTransition>
  );
}
