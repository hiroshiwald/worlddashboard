// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PlaceLine } from "../NameParts";
import { isMatch } from "../name-shapes";
import { nameStyles } from "../styles";

afterEach(cleanup);

const match = (place: string) => ({
  id: null, nameNorm: "kestrel early", name: "Kestrel Early", attention: null, alsoCalled: [], place,
  snoozeAt: null, wikiTitle: null, wikiPageviewsMonthly: null,
});

describe("a search match on no list", () => {
  it("is a valid match, and a place the screen does not know is not", () => {
    expect(isMatch(match("unlisted"))).toBe(true);
    expect(isMatch(match("elsewhere"))).toBe(false);
  });

  it("says that the name is in no list yet", () => {
    render(<PlaceLine place="unlisted" snoozeAt={null} s={nameStyles(false)} />);
    expect(screen.getByText("In no list yet")).toBeTruthy();
  });
});
