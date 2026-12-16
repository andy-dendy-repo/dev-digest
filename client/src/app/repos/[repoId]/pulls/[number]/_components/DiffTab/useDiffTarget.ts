/* useDiffTarget — scroll to and focus the brief link's target once per distinct file:line. */
"use client";

import React from "react";

export interface DiffTarget {
  file: string;
  line: number | null;
}

/**
 * `ready` = the target's card is rendered (file is in the diff and the list is not loading).
 * The card is found by comparing `dataset.diffFile`, never through a selector built from the path.
 */
export function useDiffTarget(target: DiffTarget | null | undefined, ready: boolean) {
  const doneKey = React.useRef<string | null>(null);
  const file = target?.file;
  const line = target?.line ?? null;

  React.useEffect(() => {
    if (!ready || file == null) return;
    const key = `${file}:${line ?? ""}`;
    if (doneKey.current === key) return;
    const card = [...document.querySelectorAll<HTMLElement>("[data-diff-file]")].find((el) => el.dataset.diffFile === file);
    if (!card) return;
    doneKey.current = key;
    const row =
      line == null ? null : [...card.querySelectorAll<HTMLElement>("[data-new-line]")].find((el) => el.dataset.newLine === String(line));
    (row ?? card).scrollIntoView({ block: "center" });
    card.focus({ preventScroll: true });
  }, [file, line, ready]);
}
