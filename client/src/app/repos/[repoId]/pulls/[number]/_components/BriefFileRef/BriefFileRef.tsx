/* BriefFileRef — a `file:line` reference in the brief; activating it opens the file in Files changed. */
"use client";

import React from "react";
import { s } from "./styles";

export function BriefFileRef({ text, ariaLabel, onOpen }: { text: string; ariaLabel: string; onOpen: () => void }) {
  return (
    <button type="button" className="mono" aria-label={ariaLabel} onClick={onOpen} style={s.ref}>
      {text}
    </button>
  );
}
