"use client";

import { useEffect, useState } from "react";
import { parseStoredScope, resolveScope, type Scope } from "@/lib/ai/scope";

const STORAGE_KEY = "wd-scope";

/** The World / AI switch, kept in localStorage like the theme. Only an
 * admin reads AI; everyone else always reads World. scope is null until
 * the stored choice is read and, for a stored AI choice, the session
 * check has answered. */
export function useScope(admin: boolean, sessionKnown: boolean): { scope: Scope | null; setScope: (next: Scope) => void } {
  const [stored, setStored] = useState<Scope | null>(null);

  useEffect(() => {
    setStored(parseStoredScope(localStorage.getItem(STORAGE_KEY)));
  }, []);

  const setScope = (next: Scope) => {
    localStorage.setItem(STORAGE_KEY, next);
    setStored(next);
  };

  return { scope: resolveScope(stored, admin, sessionKnown), setScope };
}
