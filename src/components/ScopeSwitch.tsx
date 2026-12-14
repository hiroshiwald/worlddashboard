"use client";

import type { Scope } from "@/lib/ai/scope";

const OPTIONS: { value: Scope; label: string }[] = [
  { value: "world", label: "World" },
  { value: "ai", label: "AI" },
];

/** World / AI segmented switch in the header. The caller shows it to the admin only. */
export default function ScopeSwitch({ scope, onChange, btnClass, dark }: {
  scope: Scope;
  onChange: (next: Scope) => void;
  btnClass: string;
  dark: boolean;
}) {
  const activeClass = dark ? "bg-slate-200 text-slate-900" : "bg-gray-900 text-white";
  return (
    <div role="group" aria-label="Scope" className={`flex border rounded-lg overflow-hidden ${btnClass}`}>
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={scope === option.value}
          onClick={() => onChange(option.value)}
          className={`px-3 py-2 text-sm font-medium ${scope === option.value ? activeClass : ""}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
