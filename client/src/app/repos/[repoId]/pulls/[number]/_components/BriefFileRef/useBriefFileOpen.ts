/* useBriefFileOpen — open a brief reference in Files changed, or remember which row points outside the PR's diff. */
"use client";

import React from "react";

export function useBriefFileOpen(
  changedPaths: readonly string[],
  onOpenFile: (path: string, line: number | null) => void,
) {
  /** Key of the row whose last click pointed at a file that is not in the diff. */
  const [missKey, setMissKey] = React.useState<string | null>(null);

  const open = (rowKey: string, path: string, line: number | null) => {
    if (changedPaths.includes(path)) {
      setMissKey(null);
      onOpenFile(path, line);
    } else {
      setMissKey(rowKey);
    }
  };

  return { open, missKey };
}
