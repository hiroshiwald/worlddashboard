import { describe, it, expect } from "vitest";
import { isAiArticle } from "@/lib/ai/is-ai";

function titled(title: string, summary: string | null = null): boolean {
  return isAiArticle({ sourceCategory: "News", title, summary });
}

describe("isAiArticle", () => {
  it("is true for any article from an AI source", () => {
    expect(isAiArticle({ sourceCategory: "AI", title: "Weekly roundup", summary: null })).toBe(true);
  });

  it("does not treat the old AI/ML category as an AI feed", () => {
    expect(isAiArticle({ sourceCategory: "AI/ML", title: "Weekly roundup", summary: null })).toBe(false);
  });

  it.each([
    "EU lawmakers pass the AI Act",
    "Nvidia's new AI-generated chip design",
    "Firms rush to adopt generative AI",
    "How A.I. is changing newsrooms",
    "OpenAI releases a new reasoning model",
    "ChatGPT reaches 900 million weekly users",
    "GPT-5 tops the leaderboard",
    "Artificial intelligence will reshape jobs, IMF says",
    "Machine learning spots tumours earlier",
    "Large language models fail at arithmetic",
    "Startups bet on LLMs for legal work",
    "Anthropic raises new funding",
    "Hugging Face hosts a million models",
    "DeepSeek shakes up chip stocks",
    "xAI opens a data center in Memphis",
    "Bundestag debattiert über das KI-Gesetz",
    "Künstliche Intelligenz verändert die Industrie",
    "L'intelligence artificielle au travail",
    "日本で生成AIの利用が拡大",
    "Deepfakes flood the election campaign",
    "Bank launches a chatbot for customers",
  ])("is true for %j", (title) => {
    expect(titled(title)).toBe(true);
  });

  it.each([
    "Google's Gemini 2.5 Pro tops a benchmark",
    "Google Gemini comes to cars",
    "Gemini app gets a new voice mode",
    "Meta Llama 4 is out",
    "Llama 3.1 runs on a phone",
    "Claude 3.5 Sonnet writes code",
    "Claude Code adds hooks",
    "Mistral Large 2 is released in Paris",
    "Grok 3 posts strong scores",
    "Musk's Grok under fire",
    "GitHub Copilot adds an agent mode",
    "Microsoft Copilot gets memory",
    "Copilot+ PCs go on sale",
    "Sora 2 makes longer videos",
  ])("is true for the qualified form in %j", (title) => {
    expect(titled(title)).toBe(true);
  });

  it.each([
    "Gemini season: what your horoscope says this week",
    "NASA marks 60 years since the Gemini 4 spacewalk",
    "Astronauts of Project Gemini remembered",
    "A llama walked into a Peru market",
    "Llamas and alpacas at the county fair",
    "Mistral wind fans wildfires in southern France",
    "Navy commissions a Mistral-class assault ship",
    "Army buys more Mistral missiles",
    "Claude Monet painting sells for $50m",
    "Jean-Claude Juncker speaks in Brussels",
    "Voters still don't grok the budget",
    "Co-pilot praised after emergency landing",
    "The copilot took control of the plane",
    "Air India flight AI 171 crash report released",
    "Air India AI-171 victims remembered",
    "IRS changes the AGI threshold",
    "Des Moines, IA votes on a new budget",
    "Sora Aoi opens a cafe",
    "Rain expected over the weekend",
  ])("is false for %j", (title) => {
    expect(titled(title)).toBe(false);
  });

  it("matches inside the summary when the title says nothing", () => {
    expect(titled("Markets wrap", "Shares rose as investors bet on machine learning.")).toBe(true);
    expect(titled("Markets wrap", "Shares rose on oil.")).toBe(false);
  });

  it("matches only whole words", () => {
    expect(titled("SAID the minister")).toBe(false);
    expect(titled("MAIN street reopens")).toBe(false);
    expect(titled("Kiosk owners strike")).toBe(false);
  });
});
