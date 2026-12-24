"use client";

import type { ReactNode } from "react";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { useShortcutLabel } from "@/registry/default/blocks/data-grid/keyboard/use-shortcut-label";

/** The keybindings add-on's `BindingChips` without the grid barrel, which would load the grid on every docs page. */
export function BindingChips({ binding }: { binding: string }): ReactNode {
  const tokens = useShortcutLabel(binding);
  return (
    <KbdGroup>
      {tokens.map((token, i) => (
        <Kbd key={i}>{token}</Kbd>
      ))}
    </KbdGroup>
  );
}
