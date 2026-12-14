"use client";

import { useEffect, useState } from "react";
import { effectiveScope, parseStoredScope, type Scope } from "@/lib/ai/scope";

const STORAGE_KEY = "wd-scope";

/** The World / AI switch, kept in localStorage like the theme. Only an
 * admin reads AI; everyone else always reads World. */
export function useScope(admin: boolean): { scope: Scope; setScope: (next: Scope) => void } {
  const [stored, setStored] = useState<Scope>("world");

  useEffect(() => {
    setStored(parseStoredScope(localStorage.getItem(STORAGE_KEY)));
  }, []);

  const setScope = (next: Scope) => {
    localStorage.setItem(STORAGE_KEY, next);
    setStored(next);
  };

  return { scope: effectiveScope(admin, stored), setScope };
}
