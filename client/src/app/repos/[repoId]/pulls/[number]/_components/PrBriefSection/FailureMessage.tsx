/* FailureMessage — why a brief request failed; a missing provider key links to Settings. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { SETTINGS_HREF } from "@/lib/routes";
import { failureKey } from "./helpers";
import { s } from "./styles";

export function FailureMessage({ error }: { error: unknown }) {
  const t = useTranslations("brief");
  return (
    <p style={s.error} role="alert">
      {t.rich(`error.${failureKey(error)}`, {
        settings: (chunks) => (
          <Link href={SETTINGS_HREF} style={s.link}>
            {chunks}
          </Link>
        ),
      })}
    </p>
  );
}
