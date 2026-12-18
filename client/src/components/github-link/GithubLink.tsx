/* GithubLink — an external link that is only ever a link when the target is an
   https://github.com/ URL (server data is untrusted); otherwise plain text. */
import React from "react";
import { safeGithubUrl } from "@/lib/github-urls";

export function GithubLink({
  href,
  children,
  className,
  style,
}: {
  href: string | null | undefined;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const safe = safeGithubUrl(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className={className} style={style}>
      {children}
    </a>
  );
}
