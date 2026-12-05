/* BlastTree — one expandable row per changed symbol: callers as file:line links, then endpoint and cron chips. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, MonoLink } from "@devdigest/ui";
import type { BlastDownstream, BlastRadiusResponse } from "@devdigest/shared";
import { callerHref, declaringFiles, symbolsWithoutCallers } from "../../helpers";
import { s } from "./styles";

interface BlastTreeProps {
  data: BlastRadiusResponse;
  repoFullName: string | null;
  /** Sha the caller lines are pinned to (already resolved by the card). */
  sha: string | null;
}

interface GroupRowProps {
  group: BlastDownstream;
  declaredIn: string[];
  repoFullName: string | null;
  sha: string | null;
  maxCallers: number;
  initiallyOpen: boolean;
}

function GroupRow({ group, declaredIn, repoFullName, sha, maxCallers, initiallyOpen }: GroupRowProps) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState(initiallyOpen);
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;

  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={s.rowButton}>
        <Chevron size={14} style={s.chevron} aria-hidden />
        <Icon.Code size={14} style={s.symbolIcon} aria-hidden />
        <span className="mono" style={s.symbolName}>{`${group.symbol}()`}</span>
        {declaredIn.length > 0 && (
          <span className="mono" style={s.declaredIn}>
            {declaredIn.join(", ")}
          </span>
        )}
        {group.truncated && <span style={s.truncated}>{t("callersTruncated", { max: maxCallers })}</span>}
        <span style={s.count}>{t("callerCount", { count: group.callers.length })}</span>
      </button>

      {open && (
        <div style={s.body}>
          {group.callers.map((c) => {
            const href = callerHref(repoFullName, sha, c);
            const location = `${c.file}:${c.line}`;
            return (
              <div key={`${c.file}:${c.line}:${c.name}`} style={s.caller}>
                <Icon.CornerDownRight size={13} style={s.callerGlyph} aria-hidden />
                {href ? (
                  <MonoLink href={href}>{location}</MonoLink>
                ) : (
                  <span className="mono" style={s.callerPlain}>
                    {location}
                  </span>
                )}
                <span className="mono" style={s.callerName}>
                  {c.name}
                </span>
              </div>
            );
          })}

          {group.endpoints_affected.length > 0 && (
            <div role="group" aria-label={t("endpoints")} style={s.chipRow}>
              {group.endpoints_affected.map((e) => (
                <Badge key={e} icon="Globe" mono color="var(--accent-text)" bg="var(--accent-bg)">
                  {e}
                </Badge>
              ))}
            </div>
          )}
          {group.crons_affected.length > 0 && (
            <div role="group" aria-label={t("crons")} style={s.chipRow}>
              {group.crons_affected.map((k) => (
                <Badge key={k} icon="Clock" mono color="var(--warn)" bg="var(--warn-bg)">
                  {k}
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function BlastTree({ data, repoFullName, sha }: BlastTreeProps) {
  const t = useTranslations("blast");
  const uncalled = symbolsWithoutCallers(data);
  return (
    <>
      <ul style={s.list}>
        {data.downstream.map((g, i) => (
          <GroupRow
            key={g.symbol}
            group={g}
            declaredIn={declaringFiles(data, g.symbol)}
            repoFullName={repoFullName}
            sha={sha}
            maxCallers={data.limits.max_callers_per_symbol}
            initiallyOpen={i === 0}
          />
        ))}
      </ul>
      {uncalled.length > 0 && <p style={s.noCallers}>{t("noCallers", { count: uncalled.length })}</p>}
    </>
  );
}
