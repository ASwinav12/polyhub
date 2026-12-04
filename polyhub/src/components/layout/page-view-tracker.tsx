"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/** Sends an aggregated, cookie-free page view (path only) for basic site analytics. */
export function PageViewTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    const supabase = createClient();
    void supabase.rpc("track_page_view", { p_path: pathname }).then(() => undefined, () => undefined);
  }, [pathname]);

  return null;
}
