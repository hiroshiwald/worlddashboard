import { describe, it, expect } from "vitest";
import { extractExcerpt, isOwnSiteLink, MAX_EXCERPT_CHARS } from "../page-excerpt";

const LONG = "Tabular foundation models are transforming predictive machine learning across many domains.";

describe("extractExcerpt", () => {
  it("starts with the page description, then the long paragraphs", () => {
    const html = `<html><head><meta property="og:description" content="A Blog post by IBM Research on Hugging Face" />
      <script>var x = "<p>${LONG} from a script</p>";</script></head>
      <body><nav><p>Models Datasets Spaces Buckets Docs Enterprise Pricing More</p></nav>
      <p>Upvote 18</p><p>${LONG}</p><p>We present <strong>RAD-TFM</strong>, which rethinks the pretraining distribution.</p></body></html>`;
    expect(extractExcerpt(html)).toBe(`A Blog post by IBM Research on Hugging Face ${LONG} We present RAD-TFM, which rethinks the pretraining distribution.`);
  });

  it("reads a name= description when there is no og:description", () => {
    expect(extractExcerpt(`<meta name="description" content="Lyria 4 &amp; co-production">`)).toBe("Lyria 4 & co-production");
  });

  it("keeps an apostrophe inside a double-quoted description, and the reverse", () => {
    expect(extractExcerpt(`<meta property="og:description" content="OpenAI's agent Skydive books trips">`)).toBe("OpenAI's agent Skydive books trips");
    expect(extractExcerpt(`<meta property='og:description' content='The "Skydive" agent'>`)).toBe('The "Skydive" agent');
  });

  it("cuts at a word end near the cap", () => {
    const html = `<p>${`${LONG} `.repeat(40)}</p>`;
    const excerpt = extractExcerpt(html);
    expect(excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
    expect(excerpt.length).toBeGreaterThan(MAX_EXCERPT_CHARS - 20);
    expect(LONG.repeat(40)).not.toBe(excerpt);
    expect(excerpt.endsWith(" ")).toBe(false);
    expect(`${LONG} `.repeat(40).startsWith(`${excerpt} `)).toBe(true);
  });

  it("is empty for a page with no description and no long paragraph", () => {
    expect(extractExcerpt("<html><body><p>Short</p></body></html>")).toBe("");
  });
});

describe("isOwnSiteLink", () => {
  it("accepts an https link on the feed's site or a subdomain", () => {
    expect(isOwnSiteLink("https://huggingface.co/blog/ibm-research/rad-tfm", "Hugging Face Blog")).toBe(true);
    expect(isOwnSiteLink("https://deepmind.google/blog/gemini-decision-2/", "Google DeepMind Blog")).toBe(true);
    expect(isOwnSiteLink("https://www.microsoft.com/en-us/research/blog/x/", "Microsoft Research")).toBe(true);
    expect(isOwnSiteLink("https://blog.sakana.ai/x", "Sakana AI")).toBe(true);
  });

  it("refuses another host, plain http, a bad link and a news outlet", () => {
    expect(isOwnSiteLink("https://evil.example/huggingface.co", "Hugging Face Blog")).toBe(false);
    expect(isOwnSiteLink("https://nothuggingface.co/x", "Hugging Face Blog")).toBe(false);
    expect(isOwnSiteLink("http://huggingface.co/blog/x", "Hugging Face Blog")).toBe(false);
    expect(isOwnSiteLink("/sakana-code-release/", "Sakana AI")).toBe(false);
    expect(isOwnSiteLink("https://www.zdnet.com/a", "ZDNet")).toBe(false);
  });
});
