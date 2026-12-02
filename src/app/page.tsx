import { MenuScreen } from "@/components/menu-screen";
import { PageTransition } from "@/components/page-transition";

export default function MenuPage() {
  return (
    <PageTransition>
      <MenuScreen />
    </PageTransition>
  );
}
