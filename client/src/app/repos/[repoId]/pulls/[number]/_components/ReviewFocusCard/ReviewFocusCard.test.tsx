import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { bt } from "@/test/brief-messages";
import { briefRecord, CHANGED_PATHS } from "@/test/brief-fixtures";
import { ReviewFocusCard } from "./ReviewFocusCard";

const items = briefRecord().review_focus;

function renderCard(over: { items?: typeof items; loading?: boolean } = {}) {
  const onOpenFile = vi.fn();
  const view = renderWithProviders(
    <ReviewFocusCard items={over.items ?? items} changedPaths={CHANGED_PATHS} onOpenFile={onOpenFile} loading={over.loading} />,
  );
  return { onOpenFile, ...view };
}

const region = () => screen.getByRole("region", { name: bt("focus.title") });
/** An item button's accessible name carries both its `file:line` and its reason (AC-85). */
const itemButton = (file: string, line: number, reason: string) =>
  screen.getByRole("button", { name: (n) => n.includes(`${file}:${line}`) && n.includes(reason) });

describe("ReviewFocusCard", () => {
  it("shows an ordered list with the count badge; Enter on an item opens that file at that line", async () => {
    const { user, onOpenFile } = renderCard();

    expect(within(region()).getByText("2")).toBeInTheDocument();
    const list = within(region()).getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText(new RegExp(items[0]!.reason))).toBeInTheDocument();

    itemButton("src/config.ts", 11, items[0]!.reason).focus();
    await user.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile).toHaveBeenLastCalledWith("src/config.ts", 11);

    await user.click(itemButton("src/limiter.ts", 42, items[1]!.reason));
    expect(onOpenFile).toHaveBeenLastCalledWith("src/limiter.ts", 42);
  });

  it("focus item on a non-changed (caller) file → 'File not in this PR's diff' in a polite status next to it, no navigation", async () => {
    const caller = { file: "src/api/public/index.ts", line: 23, reason: "Caller reads the new cap" };
    const { user, onOpenFile } = renderCard({ items: [items[0]!, caller] });
    expect(screen.queryByText(bt("notInDiff"))).not.toBeInTheDocument();

    await user.click(itemButton(caller.file, caller.line, caller.reason));

    expect(onOpenFile).not.toHaveBeenCalled();
    // ToastProvider also mounts a role="status" region, so pick ours by its text.
    const status = screen.getAllByRole("status").find((el) => el.textContent === bt("notInDiff"))!;
    expect(status).toBeDefined();
    expect(status).toHaveAttribute("aria-live", "polite");
    // the notice sits next to the item it belongs to, not on the other one
    const row = screen.getByRole("button", { name: (n) => n.includes(caller.file) }).closest("li");
    expect(row).not.toBeNull();
    expect(row).toContainElement(status);
  });

  it("empty list shows the empty text and a 0 badge; loading shows skeletons without items", () => {
    const empty = renderCard({ items: [] });
    expect(within(region()).getByText("0")).toBeInTheDocument();
    expect(screen.getByText(bt("focus.empty"))).toBeInTheDocument();
    empty.unmount();

    const loading = renderCard({ loading: true });
    expect(within(region()).getByText(bt("focus.title"))).toBeInTheDocument();
    expect(screen.queryByText(bt("focus.empty"))).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(loading.container.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
  });
});
