# Changelog

## Unreleased

- Template scripts are never rendered by default for any source: if Gemini, fallback models and Ollama all fail, the job stops at the script stage ("AI writer unavailable") and stays resumable (`ALLOW_TEMPLATE_SCRIPTS`, alias `AUTOMATION_ALLOW_TEMPLATE_CONTENT`)
- Script substance check (words per minute, fact ratio, banned filler phrases, heading-only sections) with one research-injected rewrite and chunked per-section Ollama writing; failing scripts stop before rendering (`SCRIPT_MIN_WORDS_PER_MINUTE`, `SCRIPT_MIN_FACT_RATIO`). The review modal shows the script source and substance score
- Network hardening: errors show the underlying cause (`ENOTFOUND host`, `ECONNRESET`, certificate errors), `npm run doctor:network` and a dashboard "Internet & DNS" check, proxy support (`HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY`), `NODE_DNS_IPV4_FIRST`, `NODE_AUTO_SELECT_FAMILY`, limited/retried stock and NASA requests (`STOCK_MAX_CONCURRENCY`), and jobs pause (resumable) when the network is down

- Video quality pass: the outro/"subscribe" stock animations no longer appear at the start (hook text is no longer a stock query and end-screen footage is blocklisted); a pre-TTS normalizer expands dates, numbers, units, symbols and abbreviations (`TTS_NORMALIZE`); local TTS speed is capped (`TTS_MAX_SPEED`, default 1.05); narration no longer reads "Section N" headings or template recap bullets
- Scene-matched visuals: one unique stock clip/photo per 3–7 s spoken beat chosen from the narration across Pixabay, Pexels and NASA, no reuse within a video, varied Ken Burns moves and stat lower-thirds (`VISUAL_BEATS`, `VISUAL_MIN_SHOT_SECONDS`, `VISUAL_MAX_SHOT_SECONDS`, `VISUAL_MAX_ASSETS`, `VISUAL_CLIP_RATIO`, `VISUAL_QUERY_AI`, `VISUAL_CALLOUTS`)
- Deep research: every topic gets Wikipedia and web-search background sources, read through SSRF-safe ingest and cited in the description (`DEEP_RESEARCH`, `DEEP_RESEARCH_MAX_SOURCES`); scripts follow a documentary narrative, use AI-written intro/conclusion, mention the title at most once, and are rewritten once if repetitive (`SCRIPT_REPETITION_CHECK`, `SCRIPT_MAX_TOKENS`)
- Shorts captions are timed from the Short's real audio and wrapped to at most two lines that fit the 1080×1920 frame above YouTube's UI (`SHORTS_CAPTION_MAX_CHARS`, `SHORTS_CAPTION_ALIGN`)
- Added a **News & updates** view and `GET /api/news`: dated topic candidates from public AI/tech/science RSS/Atom feeds (`NEWS_FEEDS`, `NEWS_FEEDS_ENABLED`, `NEWS_MAX_AGE_DAYS`, `NEWS_CACHE_MINUTES`), scored for freshness and cross-publisher coverage, deduplicated against content history, SSRF-checked, and fed into the Opportunity Radar (`news` source) and autonomous planning with source URLs
- Text generation retries HTTP 429 rate limits with exponential backoff that honours the server's retry delay (`AI_RATE_LIMIT_MAX_RETRIES`, `AI_RATE_LIMIT_BASE_MS`); exhausted daily quotas fail fast
- Optional Gemini Google Search grounding for planning and scripts (`GEMINI_SEARCH_GROUNDING`, billing-enabled keys only) with automatic fallback; grounded URLs are kept in `metadata.groundingSources`
- Local OpenAI-compatible TTS now supports Chatterbox-TTS-Server voice cloning: `LOCAL_TTS_VOICE_FILE` upload, `LOCAL_TTS_SEED`, `LOCAL_TTS_SPEED`, `LOCAL_TTS_LANGUAGE`, sentence chunking (`LOCAL_TTS_CHUNK_CHARS`) joined with FFmpeg, and a longer `LOCAL_TTS_TIMEOUT_MS`
- Stock photos (Pexels/Pixabay) replace placeholder slides when AI image generation fails; `VISUAL_SOURCE=stock` skips AI images
- Ollama now defaults to `qwen3:8b` (fits 6–8 GB GPUs) with `gemma3:4b`, `llama3.1:8b`, `qwen3:14b`, `gemma3:12b`, and `llama3.3` selectable
- Added [Windows local setup](docs/windows-local-setup.md), including a no-admin install path
- Fixed stock/hybrid assembly failing with FFmpeg "SAR … do not match": every input is cropped to 1920x1080 with `setsar=1`, vertical clips are skipped for 16:9, and stills are cut into short Ken Burns segments that exactly cover the narration (`IMAGE_SEGMENT_SECONDS`)
- Slideshows no longer require Chromium: a pure FFmpeg + sharp renderer is used when Playwright is missing (`SLIDESHOW_RENDERER=auto|ffmpeg|playwright`)
- Free thumbnails: when AI images are unavailable (free Gemini keys return 429 `limit: 0`), a 1280x720 thumbnail is built from a stock/NASA photo with bold title text; the no-quota answer is cached so Gemini images are not retried every scene. Placeholder thumbnails are never uploaded
- Stock search keeps to the video's niche (space/ocean/earth, or `STOCK_QUERY_HINT`) and can use the keyless NASA Image and Video Library for space topics (`NASA_IMAGES=auto|true|false`)
- Local TTS logs show per-chunk and total elapsed time, and the model label defaults to `chatterbox` for voice-file narration
- Gemini `503`/`UNAVAILABLE` and network errors are retried with backoff and a per-request timeout (`AI_REQUEST_TIMEOUT_MS`, `AI_TRANSIENT_MAX_RETRIES`), then fall back to `GEMINI_FALLBACK_MODEL` and finally an installed Ollama model that fits the GPU (`OLLAMA_FALLBACK_MODEL=auto`, `OLLAMA_MAX_MODEL_GB`). Automated runs are deferred instead of publishing template content (`AUTOMATION_ALLOW_TEMPLATE_CONTENT`)
- Create-video and channel video defaults persist on the server and in the browser across reloads
- **Autopilot** view: master ON/OFF switch (default OFF), Space channel preset, hot-topic discovery from news feeds, NASA and evergreen ideas into a "Topics to approve" queue, a weekly cadence (3 long videos on Mon/Wed/Sat 19:00 by default) and a quota-aware daily cap (`AUTOPILOT_TICK_MS`)
- News and NASA sources are read before scripting, and descriptions get a "Sources & further reading" block (`SOURCE_INGEST_ENABLED`, `DESCRIPTION_NASA_LINKS`, `NASA_API_KEY`)
- Packaging step: the script returns a matching title, 2–4 word thumbnail text and hook; free thumbnails come in 3 curiosity variants to pick from in review (`THUMBNAIL_VARIANTS`), on the most striking stock/NASA photo or a frame of the finished video, never a plain gradient when a real video exists. Older items can use **📸 New photo thumbnails**
- Auto-Shorts: 2–3 vertical cliffhanger Shorts per long video with burned captions, linking to the long video in the description and a comment, published after it goes live and staggered (`SHORTS_AUTO`, `SHORTS_PER_VIDEO`, `SHORTS_STAGGER_HOURS`, `SHORTS_LINK_COMMENT`); `BURN_CAPTIONS` controls burned captions
- Disk cleanup: deleting content removes its files; a daily job, the **Clean up now** button and `npm run cleanup [-- --apply]` purge rejected, failed and placeholder media plus orphans and old stock cache (`CLEANUP_ENABLED`, `CLEANUP_REJECTED_AFTER_DAYS`, `STOCK_CACHE_MAX_DAYS`). Approved, scheduled and published items are never touched

## v2.12.0 — 2026-11-19

- Refreshed provider defaults and selectors to the latest November 2026 models: Google Gemini 4 Hydrogen (default, free tier) plus Gemini 4 Neon and Carbon, OpenAI GPT-6.2 Sol (with GPT-6.2 Astra, GPT-6.1 Terra, and GPT-6 Luna), Anthropic Claude Fable 5.2 and Sonnet 5.5 via OpenRouter, Kimi K3.1 Pro, MiMo V2.6 (with ultraspeed), GLM-5.3 Prime/Flash, DeepSeek V4.1 Flash/V4 Pro, MiniMax M3.1 Flash, ElevenLabs Eleven v4 TTS, OpenAI GPT Image 2.6 Flare/Sunburst, Google Gemini Omni 1.2 Flash (up to 15s), Kling 4.0 (up to 30s), and Alibaba Wan 3.0 (`wan3.0-video`, up to 30s)
- Fixed `AITextService` ignoring `credentials.openai` saved by `npm run walkthrough` and `npm run credentials:setup`, and added optional `AI_MODEL`, `GEMINI_MODEL`, `OPENAI_MODEL`, and `OPENAI_IMAGE_MODEL` environment overrides
- Fixed `WanProvider` ignoring `WAN_VIDEO_MODEL` and added a test keeping `docs/providers.md` synced with runtime model defaults
- Added DeepSeek (`DEEPSEEK_API_KEY`) and MiniMax M3 text (`MINIMAX_TEXT_API_KEY`) as text providers; the existing `MINIMAX_API_KEY` still only enables MiniMax H3 video
- Moved Gemini narration to `gemini-3.8-flash-tts` ahead of Google's shutdown of the preview models
- Gemini 4 models no longer receive the ignored `temperature` parameter
- Fixed slideshow videos showing a hard-coded "Ethereal Dreamscript" subtitle, a "New content daily at 2:00 PM" end card, and "Content coming soon..." on every chapter; chapter slides now show the script's lines, and generated images are shown at full strength under a light scrim instead of 30% opacity
- When AI thumbnail generation falls back to a placeholder, productions now keep the designer's real thumbnail; a remaining placeholder no longer passes the thumbnail check or appears as a broken image in Review Studio
- Removed ambient dashboard motion, fixed doubled mobile/icon-rail nav labels, and exposed the live package version from `/health` and `/api/dashboard`
- Upgraded sharp to 0.34 so its WebAssembly build loads on platforms without a native binary, such as Android/Termux (requires Node.js 18.17+)
- Rewrote the README with dashboard screenshots, moved deep reference guides to `docs/` (`providers.md`, `features.md`, `api.md`, `troubleshooting.md`), and corrected the provider list

## v2.11.0 — 2026-10-13

- Fixed the readiness text probe failing on thinking Gemini models (`gemini-3.7-flash`, `gemini-3.1-pro-preview`): the probe budget now leaves room for thoughts, and a Gemini response that runs out of tokens before writing text is retried once with a larger budget (#63)
- Image generation failures now show the provider's actual error and a concrete fix (billing, invalid key, unavailable model, region) instead of a bare "failed:" line, including when `NODE_ENV=production` (#65)
- Image generation now falls back to Gemini when OpenAI image generation fails (and the other way round) instead of dropping straight to simulated visuals (#65)
- Added a whole-channel YouTube snapshot to Analytics (lifetime subscribers, views, and videos, plus 28-day views, watch hours, and subscriber change) that covers videos published outside Lumen and reports a disabled YouTube Analytics API instead of showing zeroes (#66)
- The dashboard server now listens on `127.0.0.1` by default; set `HOST=0.0.0.0` (with `API_KEY`) for network access (#66)
- Credential and OAuth token files are now written owner-only (`0600`), and FFmpeg inputs for looped provider clips are bounded to their timeline slot (#66)
- Bundled the DarkzSEO-compatible content audit so the preflight no longer depends on the unpublished 1.4 Python package; external 1.4+ checkouts remain opt-in through `DARKZSEO_PATH`
- Fixed regenerated narration timing, CTA metadata and template-placeholder speech leaks, configured visual-style propagation, and null manual strategy contexts
- Added explicit reschedule, publish-now, and delete-schedule controls while keeping generated content when a schedule is removed
- Fixed YouTube OAuth to use the configured loopback redirect URI instead of generating a mismatched callback

## v2.10.0 — 2026-08-24

- Added a versioned DarkzSEO discoverability preflight over a shell-free Python stdin/stdout adapter, with explicit unavailable and schema-mismatch states
- Added durable discoverability audits and findings, reviewer keep/dismiss decisions with required false-positive reasons, and review evidence carry-forward across matching audits
- Added an advisory Review Studio panel and API controls; discoverability findings never rewrite content or block publication in this release
- Added a Controlled Growth Experiments Studio that turns approved-learning title and thumbnail variants into durable post-publication test plans
- Added separate plan approval, live-start confirmation, bounded arm rotation, control restoration, and winner-adoption gates; no experiment can silently adopt a live change
- Added real YouTube evidence samples for each arm using interval deltas for impressions, estimated clicks, CTR, views, watch time, retention, engagement, subscribers, and revenue
- Added minimum-exposure, 95% evidence, retention-regression, and traffic-mix guardrails with an explicit inconclusive result when the evidence is weak or confounded
- Added four-hour experiment refresh scheduling, restart-safe SQLite state, dashboard controls, read/mutation APIs, and approved-winner handoff into future channel planning
- Added a structured channel-outcome contract with primary KPI, numeric target, measurement window, monthly production budget, and currency while retaining free-text outcome context
- Added independent YouTube subscriber and monetization collection so unavailable revenue never converts otherwise-real analytics into simulated data or false zeroes
- Extended real performance snapshots with net subscribers, watch hours, subscriber and revenue efficiency, known production cost, net revenue, and ROI evidence
- Added an Outcome & ROI Studio dashboard with target progress, evidence coverage, channel economics, and pillar, format, and provider comparisons
- Added approval-gated outcome-allocation recommendations; pending or rejected recommendations cannot change autonomous planning
- Added `GET /api/outcomes`, structured strategy validation, content-pillar propagation, database migrations, and regression coverage for goal alignment and non-monetized channels
- Established a platform-targeted audit contract for future TikTok and Instagram/Reels publishing and analytics adapters; those adapters are not included in v2.10.0

## v2.9.0 — 2026-08-23

- Added a persistent Audience Engagement Studio: tapered read-only comment sync for recent videos with a strict no-simulated-comments policy
- Added AI comment classification into themes, sentiment, and flags, with spam/scam/toxic quarantine (flag-only; no moderation actions) and a weak non-AI fallback that never invents insights
- Added approval-only reply drafting and posting with an explicit confirmation, a youtube.force-ssl re-consent gate, posting evidence, and a daily reply cap
- Added audience-demand idea mining (3+ repeated asks) into the existing approval-gated recommendations pipeline, feeding approved requests into autonomous planning
- Added an Engagement dashboard view, five /api/engagement endpoints, and a four-hour engagement sync automation slot
- Added persistent scene-aware audience-retention snapshots using YouTube's granular elapsed-time curve, with separate long-form and Shorts evidence
- Mapped retention points onto durable production scenes and classified scene-level drop-off, rewatch, strong-hold, and steady signals
- Added an accessible dashboard retention curve, scene evidence cards, manual read-only refresh, and stored-evidence API
- Added approval-gated scene-retention recommendations; missing, sparse, and simulated curves remain excluded and published videos are never edited automatically
- Added a persistent Shorts Repurposing Studio that proposes source-scene-backed vertical excerpts from an existing production without new provider calls
- Added local 9:16 FFmpeg rendering with blurred-canvas, center-crop, and stacked-focus layouts plus mobile-safe burned captions and SRT output
- Added independent Short review, evidence inheritance, scheduling, publishing-state reconciliation, and Shorts-specific analytics context
- Made narration fail-closed across production assembly, quality review, scheduling, and publishing; missing TTS can no longer silently become an approvable video
- Added narration-only scene recovery with persistent provider, model, task, generation-time, cost, and failure evidence
- Added a reasoned, reversible intentional-silence override and scene-aware silent-segment mixing for explicitly silent productions
- Added a persistent Scene Repair Studio with scene-level narration, prompts, timing, provider/task evidence, asset origin, rights state, source links, locks, and revision history
- Added selective scene editing, reordering, paid regeneration confirmation, licensed image/video replacement, narration invalidation, and scene-aware caption rebuilding
- Final scene rebuilds now create a new MP4 while preserving the previous artifact; incomplete, stale, unlicensed, or unrepaired scenes block approval
- Added a durable video-provider layer for Seedance 2.5, MiniMax H3, Gemini Omni Flash, Kling 3.0 Omni, and Wan 2.7
- Added capability-aware automatic routing with local slideshow as the no-cost default and final fallback
- Added persistent external media task IDs, provider/model evidence, cancellation handoff where supported, and restart-safe reuse of known provider tasks
- Added hybrid long-form assembly, per-production paid-seconds caps, truthful fallback metadata, and automatic synthetic-media review handoff
- Added dashboard provider controls and a separately opted-in paid AI-video readiness probe

## v2.8.0 — 2026-08-21

- Added a persistent Research & Provenance Desk with source metadata, claim-to-source links, reviewer status, notes, and evidence summaries
- Preserved exact YouTube trend and competitor source URLs through autonomous planning and into script generation
- Added AI-declared factual claims that may reference only sources supplied by the research stage
- Made unresolved claims blocking; supported claims require verified evidence and claim waivers require reviewer notes
- Added Review Studio controls for adding and reviewing sources and claims, including official, article, video, dataset, asset-license, and other evidence types
- Added realistic altered or synthetic media disclosure and passed the reviewed value into YouTube upload metadata

## v2.7.0 — 2026-08-21

- Added persistent per-stage generation checkpoints with artifact validation, bounded retry-safe backoff, and resume-from-first-incomplete behavior
- Added dashboard controls to resume failed or interrupted jobs from a selected stage while showing saved and reused stages
- Added Autonomous Channel Operator recovery from stored research, editorial plans, ideas, and interrupted generation jobs
- Preserved the actual generation stage across application restarts instead of replacing it with a generic interrupted stage
- Made scheduling idempotent per production and added YouTube upload reconciliation so recorded or uncertain uploads cannot be duplicated automatically
- Added API endpoints for individual-job and operator-run recovery plus regression coverage for restart, reuse, transient retry, and duplicate-upload safety

## v2.6.0 — 2026-08-20

- Added a user-triggered Production Readiness Gate with live text, narration, YouTube-access, local audio/video MP4, and queued-metadata probes; paid image verification is explicit opt-in
- Added persistent readiness evidence and a dashboard remediation panel; recorded blocking failures now stop autonomous runs and publishing until a later check clears them
- Added YouTube metadata normalization and fail-fast upload validation to prevent malformed AI-generated tags from reaching the upload API
- Added an approval-gated Channel Learning Engine that captures real 24-hour and 7-day performance snapshots, derives channel-relative baselines, and feeds only approved recommendations into future autonomous plans
- Added a dashboard learning review with evidence, confidence, approve/reject controls, and operator-selected title/thumbnail variants for approved packaging experiments; simulated analytics are explicitly excluded from learning
- Added a persistent Autonomous Channel Operator that turns a channel objective, audience, pillars, cadence, and guardrails into researched editorial plans and sequential end-to-end production runs
- Added dashboard strategy controls, operator-run progress and cancellation, scheduled strategy execution, and approval-gated publishing handoff
- Added local-only activation milestones for setup, first real MP4, approval, publication, and repeat generation
- Added an explicit opt-in anonymous milestone reporter with no default endpoint
- Added reproducible GitHub growth baselines and public fork census reports
- Reworked the README around product outcomes and moved release history here
- Refreshed active provider defaults and selectors for Gemini 3.7 Flash, Claude Fable 5, and the current OpenRouter catalog

## v2.5

- **Operator-first dashboard** — live jobs, content pipeline, review queue, calendar, idea backlog, analytics, and channel setup in one responsive console
- **Asynchronous generation** — generation returns immediately with a persistent job ID; progress, errors, cancellation, and restart interruptions are visible
- **Approval-first publishing** — generated content must pass quality checks, factual review, media-rights confirmation, and human approval before it can be scheduled by default
- **Review studio** — preview real video and thumbnail assets, edit title/description/tags/privacy/schedule, reject, retry, or approve
- **Brand guardrails** — channel goal, audience, voice, CTA, visual direction, timezone, and blocked-topic policy guide generation and quality review
- **Actionable operations** — pause/resume automation, webhook-ready notifications, real activity history, and warning-free linting

## v2.4

- **Guided walkthrough for first-time setup** — `npm run walkthrough` explains each choice, opens provider pages, tests keys, guides Google Cloud setup, and saves progress
- **`.env` loading fixed** — runtime and setup tools now load local environment settings
- **Safer example environment** — placeholder credentials are commented out
- **Browser OAuth opens automatically** — YouTube authorization opens in the default browser

## v2.3

- **Gemini media pipeline** — Gemini image generation (`gemini-3.1-flash-image`) and narration (`gemini-3.1-flash-tts-preview`) are supported. Text and TTS currently have free tiers; AI image generation requires Gemini paid-tier access. Gradient visuals remain the no-image-provider fallback.
- **Faster slideshow rendering** — the renderer captures one still per slide and uses FFmpeg for video and crossfades
- **Better template topics** — template mode uses curated evergreen topics and rejects malformed trend fragments
- **Model catalog correction** — removed the nonexistent `gemini-3.5-pro` entry in favor of supported Gemini models

## v2.2

- Any configured AI text provider can satisfy startup credential validation
- FFmpeg is bundled through `ffmpeg-static`
- Successful production reaches the publish queue
- Silent real MP4 output is supported when TTS is not configured
- Startup reports real versus simulated capabilities
- Missing credentials and FFmpeg produce actionable warnings
- Publish-queue logging reports queue state and timing

## v2.1

- Real AI generation for strategy, scripts, and SEO
- Optional API-key protection for mutating routes
- Private-by-default publishing and placeholder upload protection
- Scheduler, dependency, database, and publish-queue fixes
- Template scripts no longer fabricate statistics
- ESLint and GitHub Actions CI

## v2.0

- Provider and media model refresh
- OpenAI SDK v6, `@google/genai` v2.9, `replicate` v1.4, and `googleapis` v173
- Revamped setup wizard and TTS selection
- Deprecated OpenAI SDK call patterns removed
- Dynamic year handling in content strategy
- Developer-focused README and Mermaid architecture diagrams
