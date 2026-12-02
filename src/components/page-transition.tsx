import { ViewTransition } from "react";

/**
 * A page that slides in the direction of travel (DAN-100): forward from the
 * right, back from the left. The type comes from the link or the push that
 * navigated (`nav-forward`, `nav-back`); anything else (the browser's own back
 * button, a reload) changes the page without sliding. The bar at the top keeps
 * its place (`site-bar` in globals.css). In a browser without view
 * transitions the page simply changes.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition
      enter={{ "nav-forward": "nav-forward", "nav-back": "nav-back", default: "none" }}
      exit={{ "nav-forward": "nav-forward", "nav-back": "nav-back", default: "none" }}
      default="none"
    >
      {children}
    </ViewTransition>
  );
}

/** The transition types for a link or a push: on into the flow, or back out of it. */
export const FORWARD = ["nav-forward"];
export const BACK = ["nav-back"];
