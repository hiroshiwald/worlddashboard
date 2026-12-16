import { describe, it, expect } from "vitest";
import { collectMakerLinks, findMakerLinks } from "../maker-tracking";
import type { Candidate } from "../extract-v2";
import type { ExtractedRelation } from "../llm-extract";

function llm(display: string, typeHint: Candidate["typeHint"] = "product"): Candidate {
  return { display, norm: display.toLowerCase(), typeHint, layer: "llm" };
}

const MADE: ExtractedRelation = { source: "Skydive", target: "OpenAI", relation: "made_by" };

describe("findMakerLinks", () => {
  it("links a product to the maker the LLM names", () => {
    const links = findMakerLinks("OpenAI's Skydive agent books flights", [llm("Skydive"), llm("OpenAI", "company")], [MADE], null);
    expect(links).toEqual([{ productNorm: "skydive", makerNorm: "openai" }]);
  });

  it("links a product in a first-party title to the post's actor", () => {
    const links = findMakerLinks("Introducing Skydive", [llm("Skydive")], [], "OpenAI");
    expect(links).toEqual([{ productNorm: "skydive", makerNorm: "openai" }]);
  });

  it("gives a technology no actor: a lab's title can name a general method", () => {
    expect(findMakerLinks("Mixture of experts explained", [llm("Mixture of experts", "technology")], [], "Hugging Face")).toEqual([]);
  });

  it("links a technology to the maker the LLM names", () => {
    const made: ExtractedRelation = { source: "RAD-TFM", target: "IBM Research", relation: "made_by" };
    expect(findMakerLinks("RAD-TFM", [llm("RAD-TFM", "technology")], [made], null)).toEqual([{ productNorm: "rad-tfm", makerNorm: "ibm research" }]);
  });

  it("gives no actor to a name only the post's opening holds", () => {
    expect(findMakerLinks("Our new agent", [llm("Claude")], [], "OpenAI")).toEqual([]);
  });

  it("skips names that are not products or technologies, and heuristic names", () => {
    const heuristic: Candidate = { ...llm("Skydive"), layer: "dictionary" };
    expect(findMakerLinks("Sam Altman on Skydive", [llm("Sam Altman", "person"), heuristic], [], "OpenAI")).toEqual([]);
  });

  it("never makes a product its own maker", () => {
    const self: ExtractedRelation = { source: "OpenAI", target: "OpenAI", relation: "made_by" };
    expect(findMakerLinks("OpenAI", [llm("OpenAI")], [self], "OpenAI")).toEqual([]);
  });

  it("ignores other relation types", () => {
    const rel: ExtractedRelation = { source: "Skydive", target: "Google", relation: "partnership" };
    expect(findMakerLinks("A review of Skydive", [llm("Skydive")], [rel], null)).toEqual([]);
  });
});

describe("collectMakerLinks", () => {
  it("does not credit Hugging Face with a guest post's product", () => {
    const article = { id: 1, title: "Tabular foundation model RAD-TFM", sourceName: "Hugging Face Blog", link: "https://huggingface.co/blog/ibm-research/rad-tfm" };
    expect(collectMakerLinks([article], new Map([[1, [llm("RAD-TFM")]]]), new Map())).toEqual([]);
  });

  it("credits Hugging Face with its own post's product", () => {
    const article = { id: 3, title: "SmolLM4 is out", sourceName: "Hugging Face Blog", link: "https://huggingface.co/blog/smollm4" };
    const links = collectMakerLinks([article], new Map([[3, [llm("SmolLM4")]]]), new Map());
    expect(links).toEqual([{ productNorm: "smollm4", makerNorm: "hugging face" }]);
  });

  it("reads nothing from an article whose extraction failed", () => {
    const article = { id: 2, title: "Skydive", sourceName: "OpenAI News", link: "https://openai.com/index/skydive" };
    expect(collectMakerLinks([article], new Map([[2, null]]), new Map())).toEqual([]);
  });
});
