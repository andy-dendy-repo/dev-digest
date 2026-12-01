/* usePublishHeaderHeight — the PR header is sticky, so anything else that sticks
   below it (the Smart Diff group headers, which read `var(--pr-header-h)`) needs
   its height. Publishes the element's height as that CSS var on its parent (the
   page scroller) and keeps it current. */
"use client";

import React from "react";

export const PR_HEADER_HEIGHT_VAR = "--pr-header-h";

export function usePublishHeaderHeight(ref: React.RefObject<HTMLElement | null>): void {
  React.useEffect(() => {
    const el = ref.current;
    const scroller = el?.parentElement;
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const publish = () => scroller.style.setProperty(PR_HEADER_HEIGHT_VAR, `${el.offsetHeight}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
      scroller.style.removeProperty(PR_HEADER_HEIGHT_VAR);
    };
  }, [ref]);
}
