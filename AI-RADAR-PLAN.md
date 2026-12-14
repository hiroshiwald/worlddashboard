# AI Radar plan: sources, entities, Exploding Topics, costs

Prepared 2026-12-14 for the owner of worlddashboard. Planning only; no code changed.

Labels used in this document:
- (measured): counted in this run.
- (estimate): my own number. Treat it as a starting value.
- (unverified): read from search-result text because the host was blocked in this sandbox.
- A repo fact carries a file path and line number. An external fact carries a URL.

## Decisions made

The owner answered these on 2026-12-14:

- Layout: a World / AI switch in the header scopes every tab. One new tab, Rising, holds the Exploding Topics board. Rising also works in World mode. `FABLE-ROADMAP.md` section 6 says to avoid new tabs; the owner chose one new tab.
- AI content: articles from AI sources, plus articles from World sources that are tagged as AI.
- Ranking: rising items must serve four jobs. Invest early, build better, research, and publish first.
- Audience: private (owner only) first. A public freemium product follows soon. Every source therefore carries a terms-of-use value from the first build.
- X.com: none. Social signal comes from Bluesky, Hacker News and the AINews digest.
- Spend: the LLM cap stays at $10 per month, shared by World and AI. No paid data.
- Papers: count terms and authors on every arXiv AI paper. Keep full rows for 30 days, then only for Hugging Face Daily Papers and papers tied to a tracked author, model or term.
- Rising tab: the Rising board first, with today's launch tape beside it.

How an article is tagged as AI without the LLM:
1. Its source has category `AI`, or
2. It links to an entity in the AI registry (watched labs, model families, AI companies, tracked researchers), or
3. Its title matches the AI term list.

One migration stores an `is_ai` flag per article at ingest. The LLM `topic` field is not used, because heuristic articles have no topic.

How "private first" works: today every read route is public; only admin writes need a login (`src/middleware.ts:6-21`). AI reads must also require the admin login during the private phase. That is one rule in `src/middleware.ts` for `/api/ai/*` and for any request with the AI scope.

## 1. Summary

- Extend this repo. Keep all AI code in one folder and all AI tables under an `ai_` prefix, so a later split is a file move. A new repo would rebuild the ingest pipeline, the LLM budget gate, entity extraction and the growth math that already exist here, and the AI filter on the World tabs would still need changes in this repo.
- The launch set is 17 free sources that answered a live check on 2026-12-14. Most return structured JSON: arXiv, Hugging Face (papers, models, Spaces), OpenAlex, GitHub, the MCP Registry, LMArena, Polymarket and Kalshi. About 40 other candidates could not be reached from this sandbox and stay unverified. These include OpenRouter, Hacker News, Bluesky and every newsletter feed.
- Most AI entities arrive as structured fields: author names, model repo names, organization namespaces and paper keywords. The LLM (large language model, here Claude Haiku 4.5 through the batch API) is then needed only for news text. The added LLM cost is about $1 to $2 per month (estimate). arXiv publishes 4,128 to 4,549 new papers per week in the AI categories (measured). These papers are counted and linked without the LLM.
- Exploding Topics for AI reuses the pure growth function in `src/lib/entity-growth.ts`. It runs on daily term counts with a 7-day recent window and a 12-week baseline. A term is promoted only when it rises in at least two source families: papers, code, news and social. Downloads, stars and prices have no history API, so the snapshot jobs must start before any screen exists.
- Two free services that AI experts used are gone. Papers with Code shut down in July 2025 (https://hyper.ai/en/news/42900). The OSS Insight star-velocity API has returned "410 Gone" since 2026-12-04 (https://ossinsight.io/blog/ossinsight-is-shutting-down). Reddit announced the end of its RSS feeds on 2026-11-13 and of public API access by March 2027 (https://techcrunch.com/2026/09/30/reddit-is-killing-rss-feeds-ending-public-api-access-because-of-ai-bots/). A daily store of benchmark ranks, stars, downloads and prices would be a time series that no free product publishes now.

## 2. Repo decision

### 2.1 Recommendation

Extend this repo. Start with the same Neon database. Move the AI tables to a second Neon project (same repo) if the database passes 700 MB.

### 2.2 Reasons from the code

1. The engine exists. Ingest order and retention are in `src/lib/server/run-ingest.ts:138-163`. The LLM batch call and its monthly budget gate are in `src/lib/server/llm-extract.ts:541-560`. The heuristic fallback when the cap is reached is in `src/lib/server/entity-ingest.ts:700-712`. Growth states are in `src/lib/entity-growth.ts`. The surge, first-seen and cross-category detectors are in `src/lib/server/detectors.ts:19-31`. A new repo would copy or rebuild each of these.
2. The new work is the same in either repo:
   - The fetcher reads only RSS and Atom (XML feed formats). `isFetchableFeed` checks `s.type.includes("RSS") || s.type.includes("Atom")` (`src/lib/feed-fetcher.ts:486-487`). Every JSON source (arXiv API, Hugging Face, GitHub, OpenAlex) needs a new fetcher in both cases.
   - Articles are deleted after 30 days (`src/lib/server/ingest-writer.ts:123`). Term baselines need new tables in both cases.
   - The 16 entity types have no `model`, `paper` or `researcher` type (`src/lib/server/llm-extract.ts:34-38`, check constraint in `migrations/013_entity_decisions.sql`).
3. "AI filter on all tabs" filters the `articles` and `entities` tables that the six World tabs read. A separate repo cannot filter them.
4. `FABLE-ROADMAP.md` section 8.2 asks for at least two of five conditions before a split. None holds today. At public launch, a paid tier may need private ranking code. This repo is public (`gh api repos/hiroshiwald/worlddashboard` returns `"private": false`). Making the repo private meets that need without a split.

### 2.3 Boundaries that keep a split cheap

- Put AI code in `src/lib/ai/` and one route, `src/app/api/ingest-ai/route.ts`.
- Prefix every AI table with `ai_`. AI tables may reference `entities.id`. World tables never reference AI tables.
- Run AI ingest on its own GitHub Actions schedule. Then AI work never uses the time budget of the World ingest run.
- Store a `terms_of_use` value per source (for example `cc0`, `cc-by`, `non-commercial`, `paid`). A later public product then hides restricted data with one filter.

### 2.4 Split triggers

| Measured condition | Action |
|---|---|
| Database larger than 700 MB of the 1 GB Neon free cap | Move `ai_` tables to a second Neon project. Same repo. |
| A source needs a process that stays connected (Bluesky Jetstream websocket) | Run it as a GitHub Actions job that writes to Neon. Same repo. |
| Owner launches the paid tier | Make the repo private. Split into `radar-core` and `ai-radar` (`FABLE-ROADMAP.md` section 8.3) only if two conditions in section 8.2 hold. |

### 2.5 Repo documents that conflict with the request

- `RADAR-STRATEGY.md:11-22` records an operator scope freeze dated 2026-07-20: "no AI feeds". The owner lifted it for AI Radar on 2026-12-14, and that file carries a note that says so. `DEVELOPMENTS-PLAN.md:239` says "No AI Radar implementation". That line is a non-goal of the Development Cards slice only.
- `FABLE-ROADMAP.md:448` gives the LLM cap default as 5. The code default is 10 (`src/lib/server/settings.ts:20`). `DEVLOG.md:17` records the change on 2026-11-17.

## 3. Source plan

How a source connects to the code:
- An RSS or Atom source becomes a JSON entry in `src/lib/sources-data.json` with category `"AI"`. No code change. The parser keeps at most 15 items per feed and only the last 7 days (`src/lib/feed-fetcher.ts:26,31`), and each kept item can reach the LLM.
- A JSON API source needs a fetcher in `src/lib/ai/`. Its rows go to `ai_` tables and never reach the LLM.
- Rows marked "AI fetcher" in the tables are RSS feeds with too many items per day for the article pipeline. Put them through the AI fetcher with a keyword filter.

### 3.1 Tier 1: launch set (free, structured, answered on 2026-12-14)

| Source | What it yields | Endpoint | Cost and limits | Check |
|---|---|---|---|---|
| arXiv query API | Every new AI paper: arXiv ID, title, ordered author names, categories, author comment | https://export.arxiv.org/api/query?search_query=cat:cs.AI&max_results=1 | Free. 1 request per 3 seconds (https://info.arxiv.org/help/api/tou.html, unverified) | ok. 4,549 unique papers in cs.AI, cs.LG, cs.CL, cs.CV, cs.RO, stat.ML, cs.NE for Nov 30 to Dec 6; 4,128 for Nov 23 to 29 (measured) |
| Hugging Face Daily Papers | 50 to 70 curated papers per weekday, with upvotes, GitHub repo and stars, submitting organization, `ai_keywords` | https://huggingface.co/api/daily_papers?date=2026-12-11&limit=100 | Free, undocumented endpoint | ok. On 2026-12-11: 50 papers, 38 with a repo, 45 with an organization, top upvotes 106 to 159 (measured) |
| Hugging Face paper detail | Paper metadata. Linked models, datasets and Spaces come from the models, datasets and Spaces endpoints filtered by the `arxiv:{id}` tag (https://huggingface.co/docs/hub/en/paper-pages) | https://huggingface.co/api/papers/2612.02442 | Free | ok |
| Hugging Face models list | New model repos by `createdAt`; downloads, likes, `trendingScore`, `base_model` tags | https://huggingface.co/api/models?sort=createdAt&direction=-1&limit=100 | Free. 1,000 calls per 5 minutes with a free token (https://huggingface.co/docs/hub/rate-limits) | ok. Newest 2026-12-14T20:24:54Z. Test repos appear, so filter |
| Hugging Face Spaces, datasets, trending | Demos and new datasets with `trendingScore` | https://huggingface.co/api/spaces?sort=trendingScore&limit=50 | Free | ok |
| LMArena leaderboard dataset | Rank, rating, votes, organization and license per model, with full history | https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset | Free. License: check the dataset card before display | ok. Updated 2026-12-12; 304 rows in the latest split |
| OpenAlex works and authors | Author IDs, ORCID, institution ROR IDs, topics, citations. arXiv papers appear about 2 days after submission | https://api.openalex.org/works?search=agent&per-page=1 | Free key required since Feb 2026, with about $1 per day of free usage (https://developers.openalex.org/api-reference/authentication) | ok in this run without a key; plan on a key. One work cost 0.0001 USD in `meta.cost_usd` |
| GitHub Search API | New repos by creation date with stars, topics, owner, license | https://api.github.com/search/repositories?q=topic:llm+created:>2026-12-07&sort=stars | Free. 30 searches per minute with a token (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) | ok. 4,959 repos with topic `llm` created after Dec 7 |
| GitHub release Atom: vLLM, llama.cpp, Ollama, transformers | Release notes that name newly supported model architectures | https://github.com/vllm-project/vllm/releases.atom | Free. RSS path (llama.cpp through the AI fetcher: it tags builds several times a day) | ok. vLLM v0.35.0 2026-12-08; llama.cpp b13269 2026-12-14; Ollama v0.40.23-rc0 2026-12-14; transformers v5.27.1 2026-12-11 |
| Official MCP Registry | New agent tools (MCP servers) with publisher namespace and `publishedAt` | https://registry.modelcontextprotocol.io/v0/servers?limit=100 | Free. Preview API, schema may change | ok. Newest published 2026-12-14T19:18:10Z |
| PyPI feeds | New projects (`packages.xml`) and new releases (`updates.xml`) (https://docs.pypi.org/api/feeds/) | https://pypi.org/rss/packages.xml | Free. AI fetcher with keyword filter | ok. Newest 2026-12-14 |
| Crossref journal works | Papers from journals with no RSS, by ISSN (for example Neuromorphic Computing and Engineering) | https://api.crossref.org/journals/2634-4386/works?rows=2&sort=created&order=desc | Free | ok. Newest 2026-12-11 |
| Microsoft Research feed | Research posts | https://www.microsoft.com/en-us/research/feed/ | Free RSS | ok. Newest 2026-12-14 |
| Hugging Face blog feed | Release-day posts from Hugging Face, NVIDIA, Ai2 and others | https://huggingface.co/blog/feed.xml | Free RSS. A forum report says items lack a link element; test the parser on it | ok. Newest 2026-12-11 |
| Docker Hub repository API | Cumulative pulls of inference images | https://hub.docker.com/v2/repositories/ollama/ollama/ | Free | ok. `pull_count` 213,606,679 |
| Polymarket Gamma API | Market probabilities on model releases, benchmarks and AI rules | https://gamma-api.polymarket.com/markets | Free reads | ok |
| Kalshi market data | Regulated contracts with price candles | https://external-api.kalshi.com/trade-api/v2/markets (production host per https://docs.kalshi.com/getting_started/api_environments; the older `api.elections.kalshi.com` host answered in this run) | Free reads | ok |

The OpenAlex response carries a notice that asks clients to get an API key. The owner registers the key. Ingest code treats all response text as data and acts on none of it.

### 3.2 Tier 2: free or free-key, high value, not yet verified

"Not reached" means a DNS failure in this sandbox: the host is outside the session network allowlist. It says nothing about the source itself. Each row stays unverified until a session or a GitHub Actions job reaches it.

| Source | What it yields | Endpoint | Cost | Check |
|---|---|---|---|---|
| OpenRouter models API | New model slugs, including anonymous test models such as "Ox Alpha" (2026-08-20, https://thenextweb.com/news/ox-alpha-stealth-model-openrouter-anonymous-provider); price per token; context length | https://openrouter.ai/api/v1/models | Free | Not reached (sandbox DNS) |
| OpenRouter Data API | Daily top-50 model ranking by tokens | https://openrouter.ai/api/v1/datasets/rankings-daily (https://openrouter.ai/docs/api/api-reference/datasets/get-rankings-daily) | Free with a key; data under CC BY 4.0 | Not reached (sandbox DNS) |
| arXiv RSS | One daily list per category | https://rss.arxiv.org/atom/cs.AI | Free | Not reached (sandbox DNS) |
| OpenReview API v2 | Conference submissions with author profile IDs and review scores. ICLR 2027 decisions are due 2026-12-16 (https://www.iclr.cc/Conferences/2027/Dates) | https://api2.openreview.net/notes?invitation=ICLR.cc/2027/Conference/-/Submission | Free | Not reached (sandbox DNS) |
| Semantic Scholar Graph API | Author IDs, influential-citation counts | https://api.semanticscholar.org/graph/v1/paper/search | Free key | Not reached (sandbox DNS) |
| Hacker News (Algolia, Firebase, hnrss) | Show HN launches by founders, points, comments | https://hn.algolia.com/api/v1/search_by_date?tags=show_hn | Free | Not reached (sandbox DNS) |
| Bluesky Jetstream | Full public post stream; many ML researchers post there | wss://jetstream2.us-east.bsky.network/subscribe | Free WebSocket stream (https://docs.bsky.app/blog/jetstream). A WebSocket needs a process that stays connected, so it cannot run inside a Vercel function (my inference) | Not reached (sandbox DNS) |
| Epoch AI model and data-center CSVs | Parameters, training compute, organization, authors | https://epoch.ai/data/ai-models | Free, CC BY 4.0 with credit (https://epoch.ai/llms.txt) | Not reached (sandbox DNS) |
| Newsletter feeds: Simon Willison, Import AI, Interconnects, Transformer, ChinAI, AINews, Latent Space, The Decoder | Early names, policy reporting, Chinese-language sources in English | https://simonwillison.net/atom/everything/ , https://news.smol.ai/rss.xml | Free RSS | Not reached (sandbox DNS) |
| Lab feeds: OpenAI, Google DeepMind, Sakana AI | Official model and paper posts | https://openai.com/news/rss.xml , https://deepmind.google/blog/feed (both found only in third-party feed lists) | Free RSS | Not reached (sandbox DNS) |
| Anthropic API release notes | Model launches and deprecations | https://platform.claude.com/docs/en/release-notes/api | Free HTML, no RSS seen | ok, moved from docs.claude.com (301); newest 2026-12-14 |
| LiteLLM releases | Model additions and price changes across providers | https://github.com/BerriAI/litellm/releases.atom | Free Atom | Not checked |
| SEC EDGAR (Form D, XBRL) | Founders listed as related persons with amount raised; hyperscaler capital spending | https://www.sec.gov/developer | Free, 10 requests per second | Not reached (sandbox DNS) |
| UK Companies House | Company and officer records with incorporation dates | https://developer.company-information.service.gov.uk/ | Free key | Not reached (sandbox DNS) |
| Federal Register API | US AI rules and comment deadlines | https://www.federalregister.gov/api/v1/documents.json?conditions[term]=artificial+intelligence | Free | Not reached (sandbox DNS) |
| Package downloads: pypistats, npm, Open VSX, Homebrew | Weekly downloads for SDKs and coding-agent extensions | https://pypistats.org/api | Free | Not reached (sandbox DNS) |
| Wikimedia Pageviews | Daily public attention per Wikipedia article | https://wikimedia.org/api/rest_v1/metrics/pageviews/ | Free | Not reached (sandbox DNS) |
| Artificial Analysis free API | Speed, price and intelligence index per model | https://artificialanalysis.ai/api-reference | Free tier, attribution required | Not reached (sandbox DNS) |
| ModelScope and Qiita | Chinese model releases; Japanese developer articles by tag | https://modelscope.cn/.well-known/openapi.json | Free key | Not reached (sandbox DNS) |
| Arctic Shift Reddit archive | r/LocalLLaMA and r/MachineLearning posts | https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=LocalLLaMA&limit=100 | Free, no uptime guarantee, not licensed by Reddit | Not reached (sandbox DNS) |
| Cloudflare Radar AI bots | Share of AI crawler traffic per bot | https://radar.cloudflare.com/ai-insights | Free token | Not reached (sandbox DNS) |
| Manifold Markets | Play-money markets on narrow AI questions | https://api.manifold.markets/v0/search-markets?term=AI | Free | Not reached (sandbox DNS) |
| METR time horizons | Task-length capability per frontier model | https://github.com/METR/eval-analysis-public | Free | ok, but stale: newest commit 2026-03-06 |
| ACL Anthology data | Human-checked author identities for NLP papers | https://github.com/acl-org/acl-anthology | Free | ok (repo live); data file paths not confirmed |

### 3.3 Tier 3: paid or restricted

| Source | What it yields | Reference | Monthly cost | Check |
|---|---|---|---|---|
| X API, pay per use | First posts by researchers and founders | https://docs.x.com/x-api/getting-started/pricing | $0.005 per post read, pay per use. 3,000 reads is about $15; 30,000 reads is about $150. X's pages state the monthly read cap as 2 or 3 million | Price confirmed by search; page not reached (sandbox DNS) |
| Third-party X readers (twitterapi.io, SocialData) | The same posts | https://twitterapi.io/compare/vs-socialdata | $0.15 to $0.20 per 1,000 posts; about $1 to $5 for 30,000 posts | Not licensed by X; terms risk |
| Reddit Data API | Subreddit posts | https://techcrunch.com/2026/09/30/reddit-is-killing-rss-feeds-ending-public-api-access-because-of-ai-bots/ | New API requests stopped 2026-10-31; unregistered apps lose access 2027-01-12; public access ends March 2027. Commercial access by agreement only | Not reached (fetch tool refused reddit.com) |
| Product Hunt API | Launches with maker names | https://www.producthunt.com/v2/docs | Free. Business use needs approval from Product Hunt (https://www.producthunt.com/v2/docs) | Not reached (sandbox DNS) |
| Artificial Analysis commercial | Rights to show its data in a product | https://artificialanalysis.ai/data-access | Quote only | Not reached (sandbox DNS) |
| Crunchbase API | Funding, founders, investors | https://www.vendr.com/marketplace/crunchbase | Quote only. Vendr reports a median of about $20,000 per year across all Crunchbase contracts; API contracts are reported higher (third party) | Not checked |
| PitchBook | Private-market deals and valuations | https://privateequitylist.com/intelligence/pitchbook-crunchbase-api-pricing | Quote only. Buyer reports: $7,000 to $30,000 per seat per year (third party) | Not checked |
| CB Insights | Funding and company profiles | https://www.vendr.com/marketplace/cb-insights | Median about $47,000 per year; range $24,748 to $184,986 (Vendr, third party) | Not checked |
| Tracxn | Startup database | https://pipeline.zoominfo.com/sales/pitchbook-vs-tracxn | $500 to $550 per month, single user (third party) | Not checked |
| Whoxy newly registered domains | New domains with WHOIS records | https://www.whoxy.com/newly-registered-domains/ | $495; billing period not stated on the page | Not checked |
| Silicon Data GPU rental index | Daily H100 and B200 rent in USD per GPU-hour | https://www.silicondata.com/products/silicon-index?gpu=h100 | Daily values shown free on the page; data feed by quote | Not checked |
| Sensor Tower | App downloads and usage | https://creatify.ai/de/blog/sensor-tower-pricing-(2026)-plans-credits-and-what-you-ll-actually-pay | About $75,000 per year median (third party), about $6,250 per month | Not checked |
| CourtListener | AI lawsuit dockets | https://free.law/2026/05/07/api-included-in-memberships/ | Free: 125 requests per day. Higher limits come with Free Law Project membership | Not reached (sandbox DNS) |
| Google Trends API | Search interest | https://developers.google.com/search/apis/trends | Alpha, by application only | Not checked |

Every company-data vendor in this table costs more per month than the whole LLM budget. None is needed at launch.

## 4. Entity tracking

"Dedupe ID" is the key that decides that two mentions are the same entity. The existing types `person`, `company`, `organization`, `product` and `technology` cover these entities, except for the model type and new ID columns.

| Entity | Sources that give it as structured data | Dedupe ID, most trusted first | LLM needed | Existing type |
|---|---|---|---|---|
| Researcher | arXiv author lists, same day. Hugging Face Daily Papers authors: 65 of the 529 authors on that day's papers had a linked Hugging Face account on 2026-12-11 (https://huggingface.co/api/daily_papers?date=2026-12-11&limit=100). OpenAlex authorships with institution and ORCID, about 2 days later. OpenReview profile IDs. Epoch "Authors" column | 1. OpenAlex author ID (`A5...`). 2. ORCID (a researcher's registry number). 3. OpenReview profile ID (`~Name1`). 4. Normalized name plus ROR institution ID | No | `person`, with an `external_ids` column |
| Founder | SEC Form D related persons (blocked). UK Companies House officers (blocked). Product Hunt makers (non-commercial). Show HN author (a username only) | 1. Wikidata QID. 2. Companies House officer ID. 3. Normalized name plus company web domain | Yes, for funding and hiring stories in news. The current pipeline already extracts `person` with `funding` and `appointment` relations (`src/lib/server/llm-extract.ts:41-45`) | `person` |
| Model | Hugging Face repo ID (`org/name`) with `createdAt` and `base_model` tags. LMArena `model_name` and `organization`. OpenRouter slug (blocked). Epoch model rows (blocked). Inference-engine release notes | 1. Family key: organization plus base name, with size, quantization and format suffixes moved to variant fields (for example `-GGUF`, `-AWQ`, `-Instruct`, `30B-A3B`). 2. Hugging Face repo ID per variant. 3. OpenRouter slug | No, for structured sources. Yes, for names in news text | New `model` type (one migration), or `product` |
| Product or tool | GitHub repo (numeric repo ID survives renames). MCP Registry name (reverse-domain namespace, `publishedAt`). PyPI project. npm package. Hugging Face Space ID. Docker image | 1. GitHub numeric repo ID. 2. Package joined to repo through its repository URL. 3. Homepage domain | No | `product` |
| Organization | Hugging Face org namespace. GitHub org login. OpenAlex institution with ROR ID. LMArena `organization`. OpenRouter provider prefix. SEC CIK. Companies House number | 1. ROR ID (Research Organization Registry) for research bodies; use v2 only, v1 was retired 2025-12-08 (https://zenodo.org/records/6347574, unverified). 2. Wikidata QID. 3. Primary web domain. An alias table maps the HF org, GitHub org and provider prefix to one row | No, except in news | `company` or `organization` |
| Term | Hugging Face `ai_keywords` per paper. arXiv title n-grams (an n-gram is a run of 1 to 4 consecutive words). OpenAlex keywords and topics. "Long Name (ABBR)" patterns in abstracts | Lowercase string with hyphen, plural and spacing variants folded. Abbreviation pairs taken from "(ABBR)" patterns | Optional: one Haiku call for each term that becomes Rising, to write a one-line definition and a kind (method, architecture, benchmark, dataset). 20 to 50 terms per day cost under $0.50 per month (estimate) | None. New table `ai_terms` |

Points for the builder:
1. The paper is the evidence unit for researchers and terms. Its key is the arXiv ID. Hugging Face and OpenAlex both join on it (OpenAlex through DOI `10.48550/arXiv.{id}`).
2. Build the researcher graph in two passes. arXiv gives names at once. Only 5 of the 100 newest cs.LG entries carried an affiliation (https://export.arxiv.org/api/query?search_query=cat:cs.LG&max_results=100, research count). OpenAlex then adds institutions: 8 of 8 authors on paper 2612.15066 had one two days after publication (https://api.openalex.org/works/https://doi.org/10.48550/arXiv.2612.15066).
3. Never key a person on ORCID alone. In one OpenAlex sample, 7 of 13 authorships had an ORCID (measured, https://api.openalex.org/works?search=agent&per-page=1).
4. Model-name collapsing is the largest technical risk (`RADAR-STRATEGY.md`, section 2d). Write a test table of 200 real Hugging Face and OpenRouter names before the parser.
5. The fame layer works against AI. `src/lib/server/fame-sweep.ts` rates entities famous, known or obscure from Wikipedia sitelinks and pageviews. Detector signals survive only for famous entities (`src/lib/server/signal-store.ts:214-222`). New researchers, startups and models fail the Wikipedia test by definition. For AI entities, use structured evidence instead: the Hugging Face org is a watched lab, the author has an OpenAlex h-index of 20 or more, or the repo has 500 or more stars (thresholds are estimates).
6. Anchors and satellites follow `FABLE-ROADMAP.md` section 4. Anchors are the large labs and chip makers. Satellites are new model families, tools, authors and terms that appear next to them. `src/lib/server/emerging.ts` already lists new names near anchors.

## 5. Exploding Topics for AI

A "source family" is a group of sources that measure one kind of attention:
- Papers: arXiv, Hugging Face Daily Papers, OpenReview.
- Code: GitHub, Hugging Face Hub, PyPI, MCP Registry, Docker Hub.
- News: RSS articles in the `articles` table.
- Social: Hacker News, Bluesky, and X if the owner buys it.

### 5.1 What is counted

1. Count each term once per document. Store distinct documents per term, per day, per family in `ai_term_daily(term_id, day, family, docs, distinct_orgs)`.
2. Term candidates come from four places:
   - Hugging Face `ai_keywords`.
   - arXiv title n-grams after stopword removal. Keep an n-gram only if it has a capital letter, a digit or a hyphen, or if it expands an abbreviation.
   - Names from structured sources: model family keys, repo names, MCP server names.
   - Entity names that the existing pipeline extracts from AI articles.
3. Assign each document to the day the system first saw it. `DEVLOG-ARCHIVE.md:2746` records that publish-time buckets broke entity growth: late articles filled gap days.
4. Load a seed vocabulary before launch, so old words do not read as new:
   - Task and method names from the archived Papers with Code data.
   - 12 weeks of arXiv titles: about 52,000 papers at about 4,340 per week, 520 API pages of 100, about 26 minutes at 1 request per 3 seconds (estimate). Run it once as a GitHub Actions job.
5. Keep term counts for 2 years. Articles keep their 30-day retention.

### 5.2 Windows and thresholds

These are starting values. Write them down before the back-test and change them only from its results.

| Quantity | Value | Reason |
|---|---|---|
| Recent window | 7 days | Covers one full arXiv week and removes the weekend gap. Hugging Face Daily Papers listed 0 papers on Saturday 2026-12-12 (https://huggingface.co/api/daily_papers?date=2026-12-12&limit=100) |
| Baseline | The 12 weeks before the recent window, as weekly counts | Enough weeks for a mean and a spread |
| Ratio | recent docs × volume scale ÷ max(baseline weekly mean, 2) | Same form as `computeGrowth` in `src/lib/entity-growth.ts`, which uses a floor of 0.3 per day (`RATIO_FLOOR`, line 9) |
| Volume scale | baseline weekly total of the family ÷ recent total of the family | Removes holiday weeks. The Thanksgiving week had 4,128 papers against 4,549 the next week (measured) |
| z | (recent docs − baseline mean) ÷ square root of (baseline mean + 1) | A z-score says how many spreads the recent count sits above normal. This form holds for small counts |

States, in order of check:

| State | Rule |
|---|---|
| WarmingUp | Fewer than 4 baseline weeks stored for that family. Show the state and no score. |
| New | First seen in the last 14 days, absent from the seed vocabulary, at least 3 documents from at least 2 distinct first authors or repo owners. |
| Rising | Ratio at least 3, z at least 3, and at least 5 recent documents. The ratio and the minimum count match `RISING_MIN_RATIO` and `RISING_MIN_RECENT` (`src/lib/entity-growth.ts:11-12`). The z rule matches the surge detector default k = 3 (`src/lib/server/detectors.ts`). |
| Exploding | Rising in at least 2 families in the same week, or Rising for 2 weeks in a row with documents from at least 3 distinct organizations. |
| Peaked | The latest week is below half of the peak week of the last 8 weeks. |
| Steady or Falling | Same rules as `src/lib/entity-growth.ts`. |

### 5.3 Confirming signals

No single signal promotes a term. Each signal shows with a link to its evidence.

| Signal | Source | Threshold (estimate) | Guard |
|---|---|---|---|
| Distinct organizations | OpenAlex institutions, Hugging Face orgs, GitHub owners | At least 3 in the recent window | Stops one lab inflating its own term |
| Code adoption | Daily GitHub star snapshots | At least 100 stars in 7 days on a repo younger than 90 days | Stars are bought at scale: about 6 million suspected fake stars across 18,617 repos (https://arxiv.org/html/2412.13459v2). Require a second code signal |
| Model adoption | Hugging Face likes and downloads, daily snapshots | At least 50 likes in 7 days on a new repo, or an org's first model in the `trendingScore` top 100 | Drop test and clone repos |
| Paper attention | Hugging Face Daily Papers upvotes | At least 50 upvotes. The top papers on 2026-12-11 had 106 to 159 | None |
| Agent tool spread | MCP Registry | At least 3 servers from distinct namespaces name the term | Server counts reported: 35,491 on 2026-09-24 (https://www.oktopost.com/blog/mcp-registry-legacy-servers/) and 86,956 on 2026-12-09 (https://www.stingrai.io/blog/mcp-server-registry-census-2026); count only namespaces updated in the last 90 days |
| API adoption | OpenRouter daily token ranking (Data API) | New model in the daily top 50 | Source blocked; verify first |
| Developer discussion | Hacker News points | At least 100 points on one story | Source blocked; verify first |
| Market attention | Polymarket or Kalshi | A market names the term | Presence only |

### 5.4 Lead-lag record

Store the first-seen time of each term in each family. Show the path on the term page, for example papers on day 1, code on day 6, news on day 19. After 8 weeks, publish the median lead of each family over news. This record shows how early the product is. None of the competitors reviewed in this plan publishes such a record.

### 5.5 How this extends the repo's logic

1. `computeGrowth` in `src/lib/entity-growth.ts` is a pure function of counts and totals. Call it with term counts and new window constants. Do not write a second growth formula.
2. Growth has failed on live data before. `DEVLOG-ARCHIVE.md:2746` says "Growth is still wrong on live data". `DEVLOG.md:17` traced the cause to duplicate rows: "United States" had 1,593 mentions and "US" had 33, which read as Rising ×10. Terms have the same risk through spelling variants. Test term folding before any score.
3. The surge detector (`src/lib/server/detectors.ts:19-31`) uses a z-score against a 14-day baseline, but its signals are kept only for famous entities (`src/lib/server/signal-store.ts:214-222`). Run it on AI terms and AI entities without the fame gate.
4. The `cross_category` detector becomes the "family crossing" event: a term moves from papers to code, or from code to news.
5. `src/lib/server/emerging.ts` lists names first seen in the last 1 to 30 days near a famous anchor. For AI, the anchors are the watched labs. An AI entity counts as prominent when its Hugging Face org is a watched lab, its author has an OpenAlex h-index of 20 or more, or its repo has 500 or more stars (estimates). The Wikipedia test stays for World entities.

### 5.6 Validation before launch

1. Pick 20 terms that reached mainstream news in 2025, for example "Model Context Protocol", "GRPO" and "vibe coding". Pick 20 terms that rose in papers and then faded.
2. Rebuild their weekly paper counts from the arXiv API. One query per term per week returns `totalResults`, so the cost is zero.
3. Hypothesis, fixed before the run: the detector flags at least 70% of the mainstream terms 2 weeks or more before their first news peak, and at most 30% of all flags are fades. These two numbers are my proposal.
4. Report misses and false flags with the hits. Change thresholds only from this result.
5. Limit: code and social families have no history, so the back-test covers the paper family only.

## 6. What else a Bloomberg for AI needs

Each module must answer "what changed" and link to its evidence (`DESIGN.md`, spine rules 1 and 2).

| Module | Data source and check | Why an expert watches it |
|---|---|---|
| Lead-lag tape | Hugging Face `createdAt` (ok), engine release Atom (ok), OpenRouter diff (blocked), lab feeds (blocked) | Shows which channel names a model first. Measured lead time decides which feeds deserve attention. |
| Anonymous model tracker | OpenRouter model-list diff (blocked). Reports such as "Ox Alpha" on 2026-08-20 (https://www.digitalapplied.com/blog/stealth-ox-alpha-anonymous-frontier-model-appears) | Labs test frontier models under codenames before launch. Storing each codename and its later lab gives a lookup table. |
| People moves | OpenAlex institution on each new paper (ok). Companies House officers (blocked). SEC Form D related persons (blocked) | An author whose affiliation changes from a large lab to a new or blank organization may be starting a company. This is my inference; the lead-lag record can test it. |
| Price tape | OpenRouter prices, daily snapshot (blocked). LiteLLM changelog (blocked). Own median GPU rent from vast.ai listings (blocked) | Price cuts move margins. Each GPU price shows its market segment (on-demand, spot or contract), because the segments differ. |
| Adoption tape | Hugging Face downloads and likes (ok), Docker pulls (ok), PyPI (ok), pypistats, npm, Open VSX, Homebrew (blocked), OpenRouter tokens (blocked) | Downloads, pulls and token counts measure use after a launch. These series exist only from the first day of snapshots. |
| Leaderboard moves | LMArena dataset (ok; check the license on the dataset card). METR (stale). ARC Prize and Scale SEAL pages (HTML) | Rank change per release. The Papers with Code leaderboards are gone (https://hyper.ai/en/news/42900). |
| Paper radar | Hugging Face Daily Papers (ok), arXiv (ok), OpenReview (blocked) | Upvotes, code link and organization narrow about 870 papers per weekday (estimate from 4,340 per week over 5 announce days) to about 60. OpenReview scores arrive months before proceedings. |
| Agent and MCP ecosystem | MCP Registry (ok) | New tools by publisher and date. Count only namespaces updated in the last 90 days, because most registered servers stop updating (https://www.oktopost.com/blog/mcp-registry-legacy-servers/). |
| Company formation and funding | SEC Form D, UK Companies House, USPTO daily trademark files (all blocked) | Names founders and products before press. A trademark application can name a product before launch (my inference; the lead-lag record can test it). Data: https://www.uspto.gov/trademarks-application-process/checking-application-status-view-documents/trademark-bulk-data |
| Compute and capital spending | SEC XBRL capital spending of hyperscalers (blocked). Epoch Frontier Data Centers, 86 sites as of a September 2026 update (https://epoch.ai/data/frontier-data-centers, blocked) | Hyperscaler spending is the demand signal for chips and power. |
| Policy calendar | Federal Register (blocked), Open States (blocked), CourtListener at 125 requests per day (blocked) | Dated events. Example: comments on the BIS remote-access chip rule are due about 2027-01-19; law-firm notes give 18 to 20 January, so read docket BIS-2026-0628 (https://mayerbrown.com/en/insights/publications/2026/11/bis-extends-chip-controls-to-remote-access-and-tightens-license-requirements). |
| Prediction markets | Polymarket (ok), Kalshi (ok), Manifold (blocked) | A crowd probability on a release or a rule, as a number per day. |
| Business adoption | Ramp AI Index and Census BTOS (both blocked) | Ramp shows 55.8% of US businesses on Ramp paying for AI (Sept 2026, https://ramp.com/data/ai-index); Census shows 19.8% (May 2026, https://census.gov/library/stories/2026/05/ai-use-businesses.html). Show both; the gap comes from who is sampled. |
| China and Japan | ModelScope, Qiita (blocked); ChinAI and SCMP feeds (blocked) | Chinese open-weight models often appear on ModelScope and Hugging Face before Western coverage (research claim, unverified). |
| Alternative approaches | arXiv keyword queries per approach (ok), cs.NE category (ok), Crossref journals (ok), company watchlist | State-space models, diffusion language models, neuromorphic and thermodynamic computing. Examples: AMI Labs raised $1.03 billion for world models (2026-03-09, https://techcrunch.com/2026/03/09/yann-lecuns-ami-labs-raises-1-03-billion-to-build-world-models/); Inception launched the Mercury 2 diffusion model (2026-02-24, https://the-decoder.com/inception-launches-mercury-2-the-first-diffusion-based-language-reasoning-model/). |
| Incidents | AI Incident Database snapshots (blocked) | Harms per developer per month, with named products. |
| Crawler share | Cloudflare Radar (blocked) | Cloudflare reports that GPTBot's crawl share rose from 2.2% to 7.7% between May 2024 and May 2025 (https://blog.cloudflare.com/from-googlebot-to-gptbot-whos-crawling-your-site-in-2025/). Shows each lab's appetite for training data. |

## 7. Costs and limits

### 7.1 Added items per day

| Stream | Items per day | Stored in | Goes to LLM |
|---|---|---|---|
| New AI RSS feeds: lab blogs, newsletters, Hugging Face and Microsoft Research blogs, engine releases | 40 to 80 (estimate) | `articles` | Yes, cluster heads only |
| AI stories already in World sources | 50 to 150 (estimate, not measured) | `articles`, already ingested | Already paid |
| arXiv AI categories | About 590 to 650 averaged over 7 days; about 820 to 910 per announce day (from 4,128 and 4,549 per week, measured) | `ai_papers` | No |
| Hugging Face Daily Papers | 50 to 70 per weekday | Flag on `ai_papers` | No |
| New Hugging Face model repos from watched orgs or with at least 5 likes | 50 to 200 (estimate) | `ai_models` | No |
| New GitHub AI repos, top 100 by stars | 100 | `ai_repos` | No |
| MCP Registry new servers | About 630 (estimate: 57,000 added over about 90 days) | Count, plus filtered rows | No |
| Metric snapshots: downloads, likes, stars, pulls, ranks, prices | About 4,000 rows (estimate) | `ai_metric_daily` | No |

The World baseline is 500 to 1,400 articles per day (`DEVLOG.md:17`, Nov 2 to 16).

### 7.2 LLM cost

- Rate: Haiku 4.5 batch costs $0.50 per million input tokens and $2.50 per million output tokens (`src/lib/server/llm-extract.ts:27-28`). The repo assumes 300 input and 200 output tokens per article (`src/lib/server/backfill.ts:19-20`). That gives $0.00065 per article (arithmetic: 300 × $0.50 ÷ 1,000,000 + 200 × $2.50 ÷ 1,000,000).
- New AI RSS feeds: 1,200 to 2,400 articles per month, so $0.78 to $1.56 per month.
- Term definitions: 600 to 1,500 calls per month at about 150 input and 80 output tokens, so under $0.50 per month (estimate).
- Total added: about $1 to $2 per month (estimate).
- For comparison, the LLM on every arXiv abstract would cost about $12 per month at the repo's token assumption (about 18,600 papers per month). Abstracts are longer than news summaries, so the real figure is likely $12 to $20 (estimate). That alone exceeds the $10 cap.
- The current cap is $10 per month (`src/lib/server/settings.ts:20`). If every World article were an LLM head, the World feed alone would cost $9.75 to $27.30 per month (arithmetic on 500 to 1,400 articles per day). November had only 6 batch calls, and most tagging was heuristic, for a reason not yet checked (`DEVLOG.md:17`). Read the December rows of the `llm_usage` table before any decision on the cap. A cap change is an operator decision (`FABLE-ROADMAP.md:454-455`).

### 7.3 How structured sources avoid LLM cost

| Field | Structured source | LLM path it replaces |
|---|---|---|
| Researcher names and order | arXiv author list | Person extraction from text |
| Affiliation | OpenAlex institutions with ROR IDs | Organization extraction and relation guessing |
| Model names and owner | Hugging Face repo ID, LMArena row, OpenRouter slug | Product extraction and organization link |
| Tool names and owner | GitHub repo, MCP Registry namespace, PyPI project | Product extraction |
| Paper-to-model link | Hugging Face models filtered by the `arxiv:{id}` tag | Relation extraction |
| Terms | Hugging Face `ai_keywords`, title n-grams | Topic labelling |

The structured ingest never calls `submitBatch`, so it never touches the budget gate. When the cap is reached, World extraction falls back to heuristics as it does today (`src/lib/server/entity-ingest.ts:700-712`). The LLM `topic` field is empty for heuristic articles, so the AI filter must not depend on it.

### 7.4 Neon storage and compute

- The Free plan allows 1 GB of storage per project, raised from 0.5 GB (https://neon.com/blog/neon-free-plan-1-gb-per-project). Writes that grow storage fail at the cap (https://neon.com/faqs/free-plan-limits-and-quotas).
- The current database size is unknown. Run `SELECT pg_size_pretty(pg_database_size(current_database()));` and `pg_total_relation_size` per table before any AI table exists.
- Added storage per year (estimate):

| Item | All arXiv AI papers | Count all, keep full rows only for tracked papers | Hugging Face papers only |
|---|---|---|---|
| Paper rows | 160 MB | 60 MB | 40 MB |
| Author links | 80 MB | 80 MB | 6 MB |
| Term daily counts | 45 MB | 45 MB | 5 MB |
| Metric snapshots | 60 MB | 60 MB | 60 MB |
| AI RSS articles (30-day retention) | 10 MB | 10 MB | 10 MB |
| Total | about 355 MB | about 255 MB | about 120 MB |

- Compute: the Free plan gives 100 CU-hours per project per month (https://neon.com/faqs/free-plan-limits-and-quotas). A CU (compute unit) is Neon's unit of database CPU and memory. At 0.25 CU (`FABLE-ROADMAP.md:459`), a database that never sleeps uses 180 CU-hours per month (arithmetic: 0.25 × 720 hours). The cap therefore binds if the database is awake more than about 55% of hours. Ingest every 30 minutes and page ticks every 15 minutes may already keep it awake. Read the Neon Usage page before adding a second schedule.

### 7.5 Vercel and GitHub Actions

- The code sets `maxDuration = 60` (`src/app/api/ingest/route.ts:6`, `src/app/api/tick/route.ts:7`). Vercel says Hobby functions on Fluid compute have a 300-second default and maximum (https://vercel.com/changelog/higher-defaults-and-limits-for-vercel-functions-running-fluid-compute). Run `vercel inspect <deployment-url> --json` and read `timeout` before relying on it.
- Hobby cron jobs run once per day (https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing). The 30-minute ingest already runs from GitHub Actions (`.github/workflows/ingest.yml`, minutes 7 and 37). Add a second workflow for `/api/ingest-ai` at minutes 22 and 52.
- GitHub Actions minutes on standard runners are free for public repos (https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions). This repo is public. The GitHub schedule runs late at times (`DEVLOG.md:397`), so the AI route must keep its cursors in Neon and be safe to run twice.
- Long jobs run as GitHub Actions jobs that write to Neon: the 26-minute arXiv backfill and a Bluesky replay worker.
- Hobby is for non-commercial personal use only (https://vercel.com/docs/limits/fair-use-guidelines). A paid product needs the Pro plan (https://vercel.com/pricing, not fetched).
- arXiv daily pull: about 900 records on an announce day at 100 per page is 9 requests. At 1 request per 3 seconds, that is 27 seconds. It fits in 60 seconds, so give it its own invocation.

## 8. Competitor gaps

| Product | Strength | Price | Gap it leaves |
|---|---|---|---|
| Exploding Topics (Semrush) | Growth curves with a shape test and analyst review (https://explodingtopics.com/methodology) | $39 per month, billed yearly (https://explodingtopics.com/pricing-intent) | General consumer topics from search and social data; no researchers, models, code or papers |
| Glimpse | Absolute search volume on top of Google Trends | Not verified | Search only; the official Google Trends API is still alpha (https://developers.google.com/search/apis/trends) |
| AlphaSignal | Daily digest of papers and repos for ML engineers | Free digest; paid price not confirmed (https://alphasignal.ai/pricing) | An edited email; no entity pages, no time series |
| Artificial Analysis | Independent speed, price and intelligence per model | Free API at 10 to 100 requests per day (its pages disagree); commercial by contract (https://artificialanalysis.ai/documentation) | Models and providers only; no people, papers or terms |
| Epoch AI | Curated compute, parameters and cost | Free, CC BY 4.0 (https://epoch.ai/data/ai-models) | Curated list of over 3,500 models (https://epoch.ai/data/ai-models); no people, terms or social signal |
| LMArena | Human-preference rank | Free (https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) | Chat quality only |
| Hugging Face trending | Live pulse of open models | Free | Open-weight bias; the trending formula is undocumented (https://discuss.huggingface.co/t/what-factors-determine-the-trending-sort-on-hugging-face-models/126813); no closed models |
| Papers with Code | Was the free benchmark map | Shut down July 2025 (https://hyper.ai/en/news/42900) | Free benchmark history is gone |
| OSS Insight | Was the free star-velocity API | Shut down 2026-12-04 (https://ossinsight.io/blog/ossinsight-is-shutting-down) | Free star history is gone |
| CB Insights | Funding and company profiles | Median about $47,000 per year (Vendr, third party, https://www.vendr.com/marketplace/cb-insights) | Covers every sector; little open-source or paper signal |
| The Information | Original reporting on labs and deals | $399 per year; Pro $749 as an offer against a $999 list price (https://www.theinformation.com/subscribe-new) | Articles only; no structured data |
| SemiAnalysis | Chips, data centers, GPU prices | Institutional, by quote (https://semianalysis.com/faq/) | Hardware only |
| Feedly Market Intelligence | AI-sorted feeds | About $14,400 per year (https://www.capterra.com/p/10019968/Feedly-Market-Intelligence/) | General reader; no AI entity model or growth score |
| There's An AI For That | Large self-submitted tool directory | Free browsing | Self-submitted, paid placement, no independent adoption data |
| State of AI Report, Stanford AI Index | Annual synthesis (https://www.stateof.ai/llms.txt, https://hai.stanford.edu/ai-index/2026-ai-index-report) | Free | Once a year |

Gaps that no product above fills:
1. One graph that links paper author, institution, new company, model and product, with weekly growth for each.
2. Free star history and benchmark history. Both services closed in 2025 and 2026; daily snapshots rebuild them from day one.
3. A measured lead-lag record of which channel names a model first.
4. Term growth from papers and code. Exploding Topics and Glimpse start from search data, which moves later.
5. Chinese and Japanese model releases in one view with Western ones.
6. Alternative approaches outside transformer news.
7. People moves before they are announced.

Competitor prices and features come from the research run's search results and were not re-checked here.

## 9. Path to public freemium

### 9.1 Terms per source

Store one `terms` value per source from the first build:

| Value | Meaning | Examples | Shown in the public product |
|---|---|---|---|
| `open` | Public domain, CC0, or a factual API with no display limit | arXiv metadata, OpenAlex, GitHub API, MCP Registry | Yes |
| `attribution` | Free if credited | Epoch AI (CC BY 4.0), OpenRouter Data API (CC BY 4.0) | Yes, with credit |
| `licensed` | Paid or contracted access | Official X API | Yes, under the license rules |
| `non_commercial` | Free only for non-commercial use | Product Hunt API, Reddit free tier | No, until permission is given |
| `unlicensed` | No license from the data owner | Third-party X readers, Arctic Shift Reddit archive | No |

The public product filters on this column. No code path changes.

### 9.2 What the public product shows

- Derived facts: entity names, counts, growth states, rank changes and lead-lag records.
- For each piece of evidence, the headline and a link to the original.
- No full article text and no full copies of posts. This is common aggregator practice. It is not legal advice. Read the X developer agreement before any X post is displayed.

### 9.3 Infrastructure at public launch

Check each price on the vendor page on the day of the decision.

- Vercel Hobby is for non-commercial personal use only. A product with a paid tier needs Vercel Pro (https://vercel.com/pricing).
- Neon: move to a paid plan when storage passes the free cap.
- Repo visibility: this repo is public, so anyone can read the ranking rules and thresholds. Making the repo private hides them without a repo split. A private repo has a monthly limit on GitHub Actions minutes. The two ingest schedules at 48 runs per day each bill about 2,900 job-minutes per month (estimate: each job bills at least 1 minute). Move both schedules to Vercel Pro cron jobs at that point.

### 9.4 Freemium split (proposal, for a later decision)

The paid tier sells time. The lead-lag record measures that time.

| Free tier: see what is rising | Paid tier: act first |
|---|---|
| Rising board, top 20, updated daily | Rising board, full list, updated each ingest run |
| Evidence links for each item | Entity pages with lead-lag history |
| | People moves and company formation |
| | Watchlists and alerts |
| | CSV export and API |

Accounts and billing are a separate build slice. The current login has one admin password (`src/app/api/login/route.ts:8`).

## 10. Open decisions

1. How to check the sources that this sandbox could not reach. Allowing their hosts in the session network settings is one approval. A temporary GitHub Actions probe was refused in an earlier session (`DEVLOG.md`, 2026-12-12 feed repair entry).

## 11. Build slices

Each slice is one pull request. Each slice ships, then the next starts.

### 11.1 Slice 1: AI scope and AI feeds

Goal: one World / AI switch filters every visible tab to AI content, and new AI feeds supply that content.

Behavior:
1. The header shows a World / AI switch. The switch shows only to a logged-in admin (`useIsAdmin` in `src/components/AdminContext.tsx`). The choice persists in `localStorage`, as the theme does (`src/hooks/useDashboardTable.ts:141-147`).
2. World is the default. World mode behaves exactly as today.
3. An article is AI when its source category is `AI`, or when its title or summary matches the AI term list. The term list holds unambiguous terms only (for example "artificial intelligence", "large language model", "OpenAI"). Ambiguous words such as "Gemini", "Llama", "Claude" and "Mistral" count only in qualified forms (for example "Gemini model"). One pure function decides this. It has unit tests with true and false examples.
4. Migration 016 adds a nullable `articles.is_ai BOOLEAN` and a partial index on `first_seen_at` where `is_ai`. NULL means "not tagged yet". Ingest writes `is_ai` on insert. Each ingest run also tags a bounded batch of NULL rows inside its wall-clock budget, so the existing 30 days tag themselves. A change to the term list sets the column back to NULL to retag. The AI filter uses `is_ai IS TRUE`.
5. Each tab in AI mode:
   - Newsfeed: `/api/feed` accepts `scope=ai` and adds `a.is_ai` to each of its queries, cursor branches included.
   - Entities: `/api/entities` accepts `scope=ai` and keeps entities with at least one mention in an AI article.
   - Entity map: `/api/graph` and `/api/emerging` accept `scope=ai` and add `a.is_ai` to their article joins.
   - Network and Map: `/api/articles` returns `isAi` per item. The client filter keeps AI items. Network receives items filtered by scope only, so World mode stays as today.
   - Status: shows only sources with category `AI`.
6. Any GET request with `scope=ai` requires the admin login (`src/middleware.ts`). Without it, the response is 401.
7. Every tab has an honest empty state in AI mode. Example: "No AI articles yet. AI tagging started on <date>."
8. New AI feeds go into `src/lib/sources-data.json` with category `AI`. These 14 answered a live check on 2026-12-14 (items in the last 7 days in brackets):
   - OpenAI News, https://openai.com/news/rss.xml (15)
   - OpenAI Release Notes, https://openai.com/products/release-notes/rss.xml (13)
   - Google DeepMind Blog, https://deepmind.google/blog/rss.xml (gzip response; 2)
   - Google Research Blog, https://research.google/blog/rss/ (2)
   - Microsoft Research, https://www.microsoft.com/en-us/research/feed/ (2)
   - Hugging Face Blog, https://huggingface.co/blog/feed.xml (12)
   - Sakana AI, https://sakana.ai/feed (Japanese titles; 1)
   - Simon Willison's Weblog, https://simonwillison.net/atom/everything/ (Atom; 23)
   - Import AI, https://importai.substack.com/feed (weekly)
   - Interconnects, https://www.interconnects.ai/feed (3)
   - ChinAI, https://feeds.type3.audio/chinai-newsletter.rss (weekly)
   - The Decoder, https://the-decoder.com/feed/ (10 in the feed window)
   - MIT Technology Review AI, https://www.technologyreview.com/topic/artificial-intelligence/feed (6)
   - Hacker News AI stories with 100 or more points, https://hnrss.org/newest?q=AI&points=100 (20)

   Not added: AINews at news.smol.ai (no item since 2026-09-09), Latent Space and Transformer (redirect to hosts this sandbox blocks), Nature Machine Intelligence (redirects to a login), GitHub release feeds (blocked here), Anthropic (no official feed).

Out of scope for slice 1: the Rising tab, structured sources (arXiv API, Hugging Face, GitHub), the AI entity registry, term counting, and the `terms` field per source.

Cost: about 25 to 35 added articles per day (from the counts above) reach the LLM, under $1 per month (estimate), inside the shared $10 cap.

Tests: the AI term function; `scope` parsing in each route; the middleware rule; the client filter; one Postgres integration test of the Newsfeed query with `is_ai`; Playwright checks of the switch, one tab in AI mode, and one empty state.

Go-live: run `migrations/016` in the Neon SQL Editor, then merge. Ingest tags the existing articles over the next runs.

Rollback: revert the pull request. The column is additive and can stay.

### 11.2 Later slices

2. Structured AI ingest: arXiv API, Hugging Face Daily Papers and models, GitHub search, MCP Registry. `ai_` tables, a `terms` value per source, and a separate GitHub Actions schedule. An AI entity registry (watched labs, model families) adds the entity rule to the AI tag.
3. Rising tab: term counts per day and family, the 12-week arXiv backfill, the back-test from section 5.6, the Rising board and the launch tape.
4. Metric snapshots: stars, downloads, likes, LMArena ranks and prediction-market prices, stored daily.
5. Companies and policy: SEC Form D, UK Companies House, Federal Register.
6. Public freemium: section 9.
