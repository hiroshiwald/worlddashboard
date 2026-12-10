// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { skipKey } from "../name-keys";

function keyOn(html: string, init: KeyboardEventInit = {}): KeyboardEvent {
  document.body.innerHTML = html;
  const ev = new KeyboardEvent("keydown", { key: "j", ...init });
  Object.defineProperty(ev, "target", { value: document.body.firstElementChild });
  return ev;
}

describe("skipKey", () => {
  it("skips keys typed in any text field, also a password field", () => {
    for (const html of ['<input type="password">', '<input type="text">', "<input>", '<input type="search">', "<textarea></textarea>", "<select></select>", '<div contenteditable="true"></div>']) {
      expect(skipKey(keyOn(html), false)).toBe(true);
    }
  });

  it("keeps keys on a row, a button or a checkbox, and skips them with a modifier or an open dialog", () => {
    for (const html of ['<tr tabindex="0"></tr>', "<button></button>", '<input type="checkbox">']) {
      expect(skipKey(keyOn(html), false)).toBe(false);
    }
    expect(skipKey(keyOn("<button></button>", { ctrlKey: true }), false)).toBe(true);
    expect(skipKey(keyOn("<button></button>"), true)).toBe(true);
  });
});
