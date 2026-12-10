// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import NamePanel, { type PanelHandlers } from "../NamePanel";
import { rowItem } from "../name-items";
import { nameStyles } from "../styles";

afterEach(cleanup);

describe("NamePanel", () => {
  it("sends the main's level with a Separate", () => {
    const item = rowItem({
      id: 4, nameNorm: null, name: "Fidelity", attention: "watch", wikiTitle: null, mentions7: 0, mentions30: 0, outlets30: 0,
      lastMentionAt: null, headline: null, firstByOutlet: [], alsoCalled: [{ id: 5, name: "Kestrel" }], snoozeAt: null, sinceSnooze: null, sameAs: null,
    });
    const on: PanelHandlers = { close: vi.fn(), level: vi.fn(), separate: vi.fn(), combineSuggested: vi.fn(), no: vi.fn() };
    render(<NamePanel item={item} admin={true} s={nameStyles(false)} on={on} />);
    fireEvent.click(screen.getByRole("button", { name: "Separate" }));
    expect(on.separate).toHaveBeenCalledWith({ id: 5, name: "Kestrel" }, 4, "watch");
  });
});
