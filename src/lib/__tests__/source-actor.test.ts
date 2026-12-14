import { describe, it, expect } from "vitest";
import { sourceActor } from "../source-actor";

describe("sourceActor", () => {
  it("names the publisher of a first-party feed", () => {
    expect(sourceActor("Hugging Face Blog")).toBe("Hugging Face");
    expect(sourceActor("OpenAI Release Notes")).toBe("OpenAI");
    expect(sourceActor("Google DeepMind Blog")).toBe("Google DeepMind");
  });

  it("is null for a news outlet and for an unknown source", () => {
    expect(sourceActor("MIT Technology Review AI")).toBeNull();
    expect(sourceActor("No Such Feed")).toBeNull();
  });
});
