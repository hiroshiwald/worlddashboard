import { describe, it, expect } from "vitest";
import { articleActor, sourceActor } from "../source-actor";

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

describe("articleActor", () => {
  it("is the source's actor for its own posts", () => {
    expect(articleActor("Hugging Face Blog", "https://huggingface.co/blog/rad-intro")).toBe("Hugging Face");
    expect(articleActor("Hugging Face Blog", "https://huggingface.co/blog/huggingface/recall-eval")).toBe("Hugging Face");
    expect(articleActor("OpenAI News", "https://openai.com/index/skydive")).toBe("OpenAI");
    expect(articleActor("Hugging Face Blog", "https://huggingface.co/blog/zh/recall-eval")).toBe("Hugging Face");
  });

  it("is null for a post another organization wrote on the Hugging Face Blog", () => {
    expect(articleActor("Hugging Face Blog", "https://huggingface.co/blog/ibm-research/rad-tfm")).toBeNull();
    expect(articleActor("Hugging Face Blog", "https://huggingface.co/blog/nvidia/kumo-labs-model")).toBeNull();
  });

  it("keeps the actor when the link does not parse, and stays null for a news outlet", () => {
    expect(articleActor("Hugging Face Blog", "not a link")).toBe("Hugging Face");
    expect(articleActor("ZDNet", "https://huggingface.co/blog/ibm-research/rad-tfm")).toBeNull();
  });
});
