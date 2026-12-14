// Decides whether an article is about AI, without the LLM (AI-RADAR-PLAN.md
// 11.1 item 3). After a change to these lists, run
// `UPDATE articles SET is_ai = NULL` in the Neon SQL Editor; ingest then
// retags the stored articles over the next runs (src/lib/ai/tagging.ts).

/** Source category of the AI feeds in sources-data.json. */
export const AI_CATEGORY = "AI";

/** Unambiguous in any letter case. */
const ANY_CASE_TERMS = [
  "artificial (?:general )?intelligence",
  "machine learning",
  "deep learning",
  // Not a bare "neural network": biology uses it for brains.
  "(?:artificial|deep|convolutional|graph) neural networks?",
  "(?:large )?language models?",
  "foundation models?",
  "frontier models?",
  "chatbots?",
  "deepfakes?",
  "OpenAI",
  "ChatGPT",
  "GPT-\\d",
  "DeepMind",
  "DeepSeek",
  "Midjourney",
  "Stable Diffusion",
  "Qwen",
  "intelligence artificielle",
  "inteligencia artificial",
  "künstliche intelligenz",
];

/** Unambiguous only in this exact letter case. */
const EXACT_CASE_TERMS = [
  // Air India flight numbers ("AI 171") are removed first; see withoutFlightNumbers.
  "AI",
  "A\\.I\\.",
  "LLMs?",
  "GenAI",
  "xAI",
  "Anthropic",
  "Hugging Face",
  // German for AI ("KI-Gesetz").
  "KI",
];

/** Ambiguous names count only in these forms. Forms that already hold "AI",
 * "OpenAI", "Anthropic" or "xAI" ("Gemini AI", "Anthropic's Claude") are
 * covered by the lists above. */
const QUALIFIED_FORMS = [
  // Gemini: not the zodiac sign or NASA's Project Gemini. A numbered NASA
  // mission ("Gemini 4") also matches: Google's model versions ("Gemini 3")
  // are far more frequent in current news.
  "Google(?:'s|’s)? Gemini",
  "Gemini (?:\\d+(?:\\.\\d+)?|Pro|Ultra|Flash|Nano|Advanced|Live|CLI|app|models?|chatbot|assistant)",
  // Llama: not the animal.
  "Meta(?:'s|’s)? Llama",
  "Code Llama",
  "Llama (?:\\d+(?:\\.\\d+)?|models?)",
  // Claude: not a person's name.
  "Claude (?:\\d+(?:\\.\\d+)?|Opus|Sonnet|Haiku|Code|chatbot|models?)",
  // Mistral: not the wind, the warship class or the missile.
  "Mistral (?:Large|Medium|Small|NeMo|7B|models?)",
  // Grok: not the verb.
  "Grok (?:\\d+(?:\\.\\d+)?|chatbot)",
  "Musk(?:'s|’s) Grok",
  // Copilot: not an aircraft's co-pilot ("Copilot Hailed After Landing").
  "(?:GitHub|Microsoft)(?:'s|’s)? Copilot",
  "Copilot(?:\\+| Pro| Studio)",
  // Sora: not a given name.
  "Sora \\d",
];

/** A term matches only as whole words: no letter or digit right before or after it. */
function wholeWords(terms: string[], flags: string): RegExp {
  return new RegExp(`(?<!\\w)(?:${terms.join("|")})(?!\\w)`, flags);
}

const ANY_CASE = wholeWords(ANY_CASE_TERMS, "i");
const EXACT_CASE = wholeWords([...EXACT_CASE_TERMS, ...QUALIFIED_FORMS], "");

const AIR_INDIA = /Air India/i;
const FLIGHT_NUMBER = /(?<!\w)AI[\s-]?\d+(?!\w)/g;

/** Pure. Removes "AI 171", "AI-171" and "AI171" when the text names Air
 * India, so its flight numbers are not the term AI. Elsewhere "AI 2027"
 * and "AI 100" stay. */
function withoutFlightNumbers(text: string): string {
  if (!AIR_INDIA.test(text)) return text;
  return text.replace(FLIGHT_NUMBER, " ");
}

export interface AiTagInput {
  sourceCategory: string;
  title: string;
  summary: string | null;
}

/** Pure. True when the source is an AI feed, or the title or summary names AI. */
export function isAiArticle(article: AiTagInput): boolean {
  if (article.sourceCategory === AI_CATEGORY) return true;
  const text = withoutFlightNumbers(`${article.title}\n${article.summary ?? ""}`);
  return ANY_CASE.test(text) || EXACT_CASE.test(text);
}
