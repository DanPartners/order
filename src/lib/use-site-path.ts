"use client";

import { useSyncExternalStore } from "react";
import { placeOf, prefixOf, withPrefix } from "./site";

/**
 * `sitePath` for rendering. The server cannot know the address (the page is
 * the rewritten one), so the first render, which must match the server's, has
 * no prefix and the browser's render adds it.
 */
export function useSitePath(): (path: string) => string {
  const prefix = useSyncExternalStore(
    () => () => {},
    () => prefixOf(placeOf()),
    () => "",
  );
  return (path) => withPrefix(prefix, path);
}
