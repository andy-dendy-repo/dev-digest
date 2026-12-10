/* Resolve a string of the `brief` catalog through the real next-intl formatter, so tests
   assert on catalog text instead of hard-coded copies (SPEC-02 AC-84). Throws when the key
   does not exist, which makes a missing catalog entry a clear test failure. */
import { createTranslator, type AbstractIntlMessages } from "next-intl";
import { messages } from "@/test/render";

function lookup(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined),
      (messages as Record<string, unknown>).brief,
    );
}

export function bt(key: string, values?: Record<string, string | number>): string {
  if (typeof lookup(key) !== "string") throw new Error(`messages/en/brief.json has no string "${key}"`);
  const t = createTranslator({ locale: "en", messages: messages as AbstractIntlMessages, namespace: "brief" });
  return (t as unknown as (k: string, v?: Record<string, string | number>) => string)(key, values);
}
