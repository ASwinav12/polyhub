"use client";

import { useEffect } from "react";

/**
 * Flags the document as hydrated. globals.css keeps [data-reveal] elements
 * visible when this never runs (the client bundle failed to load or hydration
 * stalled), so a broken client can no longer leave the page blank.
 */
export function HydrationMarker() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "true";
  }, []);
  return null;
}
