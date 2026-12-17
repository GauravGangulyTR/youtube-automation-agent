# Complete setup and usage guide

A step-by-step guide to running this agent on a personal Windows laptop for a faceless **Space & Science "What If"** channel, narrated in **your own cloned voice**.

It assumes this hardware (any similar laptop works):

| Part | Value |
| --- | --- |
| CPU | Intel Core i5-13450HX |
| RAM | 24 GB |
| GPU | NVIDIA GeForce RTX 4050 Laptop, 6 GB VRAM |
| Disk | About 30 GB free is enough (models, voice server, rendered videos) |
| OS | Windows 11, 64-bit, with administrator rights |

> On a work laptop without admin rights, use [Windows local setup](windows-local-setup.md) instead; it covers the portable, no-admin install.

**Contents**

1. [What the agent does](#1-what-the-agent-does)
2. [How a video is made](#2-how-a-video-is-made)
3. [What it costs](#3-what-it-costs)
4. [Install the tools](#4-install-the-tools)
5. [Download and install the agent](#5-download-and-install-the-agent)
6. [Get your free API keys](#6-get-your-free-api-keys)
7. [Set up the voice server (Chatterbox)](#7-set-up-the-voice-server-chatterbox)
8. [Record your voice sample](#8-record-your-voice-sample)
9. [Clone and test your voice](#9-clone-and-test-your-voice)
10. [Configure the agent (.env)](#10-configure-the-agent-env)
11. [Start the agent and fill in Channel setup](#11-start-the-agent-and-fill-in-channel-setup)
12. [Make your first video](#12-make-your-first-video)
13. [Review, approve, and publish](#13-review-approve-and-publish)
14. [Connect YouTube (optional)](#14-connect-youtube-optional)
15. [Daily and weekly routine](#15-daily-and-weekly-routine)
16. [Optional: Ollama as an offline backup](#16-optional-ollama-as-an-offline-backup)
17. [Updating](#17-updating)
18. [Getting a real video on the free stack](#18-getting-a-real-video-on-the-free-stack-december-2026-update)
19. [Autopilot, Shorts, captions, thumbnails and cleanup](#19-autopilot-shorts-captions-thumbnails-and-cleanup-2027-update)
20. [Troubleshooting](#20-troubleshooting)
21. [Rules and good practice](#21-rules-and-good-practice)

---

## 1. What the agent does

The agent is a local web app (a dashboard at `http://127.0.0.1:3456`) that runs a team of AI "agents", each doing one job of a YouTube production team:

| Agent / feature | What it does for you |
| --- | --- |
| **News & updates** | Reads NASA, Space.com, Universe Today (or any feeds you choose) and lists fresh, dated stories, ranked by how new they are and how many outlets cover them. Skips topics you have already made. |
| **Outlier radar** | Finds videos in your niche that perform far above their channel's normal views, and ideas your audience asks for. |
| **Content strategy** | Plans topics, angles, and a content calendar from your channel goal, audience, news, and radar. |
| **Source ingest + Evidence Desk** | Reads an article or URL you give it and records which facts came from which source, so scripts cite real sources. |
| **Script writer** | Writes a hook, a story-driven script, chapters, and a call to action in your brand voice. |
| **Narration (TTS)** | Turns the script into speech—**in your own voice** through the local Chatterbox server. |
| **Visuals** | Finds free Pexels stock photos and videos for each scene, and adds slow Ken Burns zooms. |
| **Video assembly** | Uses FFmpeg to join narration, visuals, transitions, animated word-by-word captions, and optional background music into a real MP4. |
| **Thumbnail designer** | Creates a thumbnail and lets you preview it in a simulated YouTube feed (mobile/desktop, dark/light). |
| **SEO optimizer** | Writes titles, descriptions, tags, and chapters. |
| **Shorts** | Cuts vertical Shorts from the long video. |
| **Dubbing studio** | Translates and dubs into 10 languages (Hindi, Spanish, and more). |
| **Quality review** | Checks for blocked topics, missing sources, and placeholder media before you can approve. |
| **Publishing & scheduling** | Uploads approved videos to YouTube at scheduled times (only after you connect YouTube). |
| **Analytics & engagement** | Reads views, retention, and comments, and suggests lessons for future videos—which you approve before they are used. |
| **Autonomous operator** | Optional: plans and produces videos on its own from your channel mandate. **It still waits for your approval before anything is published.** |

**What it does not do:** it never publishes without your approval, it does not invent statistics it cannot source, and it does not make you famous by itself—topic choice, titles, and thumbnails still need your judgement.

## 2. How a video is made

```mermaid
flowchart LR
    A[News feeds / Outlier radar / your idea] --> B[Strategy: pick topic & angle]
    B --> C[Source ingest + Evidence Desk]
    C --> D[Script writer - Gemini]
    D --> E[Narration in your voice - Chatterbox]
    D --> F[Visuals - Pexels stock + Ken Burns]
    E --> G[FFmpeg assembly + captions + music]
    F --> G
    G --> H[Thumbnail + SEO + Shorts]
    H --> I{You review & approve}
    I -->|approved| J[Schedule / upload to YouTube]
    I -->|changes| D
    J --> K[Analytics & comments]
    K --> B
```

Everything runs on your laptop. Only the text writing goes to Google Gemini (with your key), and stock media comes from Pexels.

## 3. What it costs

| Piece | Cost | Limit to know about |
| --- | --- | --- |
| Gemini text | Free tier | Only a few requests per minute and a small daily quota. One video uses several requests, so expect **about 2–5 videos per day**. The agent waits and retries automatically when it hits the per-minute limit. The quota resets at midnight US Pacific time (1:30 PM IST in winter, 12:30 PM IST in summer). |
| Chatterbox voice | Free, local | Uses your GPU. |
| Pexels stock media | Free | Generous limits for this use. |
| Video rendering | Free, local | Uses FFmpeg on your CPU. |
| YouTube API | Free | Daily upload quota is enough for a few uploads per day. |

Free Gemini keys **cannot** generate images or use Google Search grounding; the agent automatically uses Pexels instead, and writes scripts without search grounding.

---

## 4. Install the tools

Open **PowerShell as Administrator** (Start → type *PowerShell* → right-click → *Run as administrator*) and run:

```powershell
winget install Git.Git
winget install OpenJS.NodeJS.LTS
winget install Python.Python.3.10
```

- **Git** downloads the code.
- **Node.js LTS** runs the agent.
- **Python 3.10** runs the Chatterbox voice server. It must be **3.10**—Chatterbox's dependencies don't install on 3.11 or newer.

Then update your NVIDIA driver from the **NVIDIA App** (or nvidia.com/drivers).

Close PowerShell, open a **new normal** PowerShell window, and check:

```powershell
git --version
node -v        # should print v22 or newer
npm -v
py -3.10 --version
nvidia-smi     # should list the RTX 4050
```

If `npm` says "running scripts is disabled on this system", run once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## 5. Download and install the agent

```powershell
cd $HOME\Documents
git clone https://github.com/GauravGangulyTR/youtube-automation-agent.git
cd youtube-automation-agent
npm ci
npx playwright install chromium
```

`npm ci` installs everything, including FFmpeg. `playwright install chromium` is **optional**: it downloads a small browser for the fancier HTML slide style. Without it, the agent renders slides, Ken Burns motion and thumbnails with FFmpeg and sharp only, so you still get a real MP4. If the Chromium download stalls, skip it.

Optional check that everything works:

```powershell
npm test
```

## 6. Get your free API keys

1. **Gemini** — go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey), sign in with a Google account, click **Create API key**, and copy it.
2. **Pexels** — go to [pexels.com/api](https://www.pexels.com/api/), create a free account, request an API key, and copy it.
   - **If Pexels key requests are paused**, use **Pixabay** instead (also free): create an account at [pixabay.com](https://pixabay.com/), open [pixabay.com/api/docs](https://pixabay.com/api/docs/) while logged in, and copy the key shown under *Parameters → key*. Put it in `.env` as `PIXABAY_API_KEY=...` and leave `PEXELS_API_KEY` out. You can also set both; Pixabay is then used whenever Pexels finds nothing.

Now run the setup wizard inside the agent folder:

```powershell
npm run walkthrough
```

Use the arrow keys and Enter to choose; right-click pastes. Answer each prompt like this:

| Prompt | Your answer |
| --- | --- |
| An AI provider is already configured. Set up a different one? | **No** (only shown if Gemini is already set up) |
| Which AI provider do you want to use? | **Google Gemini — free text/TTS tiers; paid AI images** |
| Paste your gemini API key | Paste your AI Studio key, then press Enter. Nothing shows on screen while you paste; that's normal. |
| Model to use | **gemini-4-hydrogen** (the default; press Enter) |
| That key didn't work. Try pasting it again? | **Yes**, then paste the key again |
| Which video provider should YouTube Automation Agent use? | **Local slideshow — no external video charges** |
| How do you want to proceed? (YouTube) | **Skip for now** (section 14 covers connecting YouTube) |
| What's your channel called? | `Nova Ifs` |
| How often should it post? | **3 times per week** |
| Describe your target audience in one line | `Curious viewers 13-45 worldwide who love space, physics and mind-bending what-if scenarios` |

The final summary will show **Generate images**, **AI video clips** and **Upload to YouTube** as missing. That's expected: free Gemini keys can't make images (Pixabay/Pexels is used instead), you chose the free slideshow, and you skipped YouTube.

If you instead see the older setup menu, answer its extra prompts like this:

| Prompt | Your answer |
| --- | --- |
| Enter channel description | `What if the Sun vanished? What if Earth stopped spinning? Real space science, explained through mind-bending what-if scenarios.` |
| Enter default video category ID | `28` (Science & Technology) |
| Select default privacy setting | **private** |
| Enter your website URL / business email | Leave empty, or add an email you want to be public |
| Select content types to generate | Tick **Explainers** and **Stories** with Space, untick the rest, then press Enter |
| Enter competitor channel IDs | Leave empty for now |
| Preferred posting time | `04:30` (about 6 PM US Eastern) |
| Select your preferred Text-to-Speech service | **Skip TTS Setup** (your own voice is set in `.env`, section 10) |

The wizard creates a short `.env` file in the agent folder and saves your API key and channel answers in `config\credentials.json`. Never share or upload either file; they hold your keys.

---

## 7. Set up the voice server (Chatterbox)

[Chatterbox-TTS-Server](https://github.com/devnen/Chatterbox-TTS-Server) is a free, open-source program that clones a voice from a short recording and speaks any text in it. It runs locally on your RTX 4050.

```powershell
cd $HOME\Documents
git clone https://github.com/devnen/Chatterbox-TTS-Server.git
cd Chatterbox-TTS-Server
.\start.bat
```

On the first run the launcher asks a few questions:

1. **Installation type** → choose **Portable Mode** (the default). It creates its own private Python 3.10, so it won't clash with anything else.
2. **Hardware** → choose **NVIDIA GPU (CUDA)**.
3. Wait. It downloads PyTorch and the model—several GB, 10–30 minutes depending on your internet.

When it finishes, it starts the server and opens the web UI at **http://127.0.0.1:8004**. Keep this window open while making videos.

Next time, just run `.\start.bat` again; it starts in seconds.

**Check that it uses your GPU.** On the RTX 4050 a 1,500-character chunk should take well under a minute. If each chunk takes several minutes, Chatterbox is running on the CPU. To check:

1. Look at the Chatterbox console window when it starts: it should mention `cuda`, not `cpu`.
2. In the Chatterbox folder, run:

   ```powershell
   .\python_embedded\python.exe -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
   ```

   You should see `True NVIDIA GeForce RTX 4050 Laptop GPU`. If you see `False`, re-run the installer and pick **NVIDIA GPU (CUDA)**, and update your NVIDIA driver.
3. In Chatterbox's `config.yaml`, make sure the `device` setting is `auto` or `cuda` (not `cpu`), then restart it.

The agent's log shows each narration chunk with its elapsed time, so you can see the speed while it runs.

**Which engine?** The web UI has an engine dropdown:

- **Original Chatterbox** — best English quality and has an *Exaggeration* (emotion) slider. Recommended for narration.
- **Chatterbox-Turbo** — faster and lighter on VRAM. Use it if Original is slow or runs out of memory.
- **Multilingual** — only if you narrate in another language (for example Hindi). Then also set `LOCAL_TTS_LANGUAGE` (section 10).

## 8. Record your voice sample

This is the most important step for good narration. The clone copies **everything** in the sample: your tone, your mic, the room echo, and any background noise.

### What you need

- A quiet room with soft things (bed, curtains, wardrobe of clothes) to reduce echo. A closet full of clothes is excellent.
- A microphone. A USB mic or a good headset mic is best; a phone's voice recorder held 15–20 cm from your mouth also works well. Avoid the laptop's built-in mic if possible.
- A recorder:
  - **Windows Sound Recorder** (built into Windows), or
  - **Audacity** (free, `winget install Audacity.Audacity`) for trimming and noise removal.

### How to record

1. Turn off fans, AC, and notifications. Close the window.
2. Sit or stand comfortably, mic slightly to the side of your mouth (to avoid "p" and "b" pops), 15–20 cm away.
3. Speak in the **exact style you want in your videos**—for a "What If" space channel: calm, curious, slightly dramatic, like a documentary narrator. Not a monotone reading voice.
4. Record **20–30 seconds** of continuous speech; you will trim it to the best **10–20 seconds**.
5. Do 3–4 takes and keep the best one.

### What to read

Read something in the style of your channel. For example:

> What if the Sun suddenly disappeared? For eight minutes, nothing would change. The sky would still be bright, and the Earth would feel warm. But then, all at once, the light would go out. And without the Sun's gravity holding us, our planet would drift off into the darkness of space, travelling in a straight line at nearly thirty kilometres every second. So what would happen to us next?

### Clean it up (Audacity)

1. **Trim** silence at the start and end, and any mistakes, coughs, or breaths that are too loud. Keep 10–20 seconds.
2. If there is a constant hiss: select a second of silence → **Effect → Noise Removal and Repair → Noise Reduction → Get Noise Profile**, then select all → apply it gently (6–12 dB).
3. **Effect → Normalize** to −1 dB so the volume is consistent.
4. **File → Export Audio** as **WAV**, mono, 24000 Hz or 44100 Hz, 16-bit. Name it `my_voice.wav`.

### Checklist for a good sample

- [ ] 10–20 seconds long
- [ ] Only your voice—no music, no other people, no TV
- [ ] No echo; sounds "close" and clear
- [ ] Natural, expressive delivery in your channel's style
- [ ] Consistent volume, no clipping (no crackling on loud words)
- [ ] It's **your** voice (only clone voices you own or have permission to use)

## 9. Clone and test your voice

1. Copy `my_voice.wav` into the server's reference folder:

   ```powershell
   Copy-Item $HOME\Music\my_voice.wav $HOME\Documents\Chatterbox-TTS-Server\reference_audio\
   ```

   (Or use the **upload** button in the web UI's reference audio section.)

2. In the web UI at http://127.0.0.1:8004:
   - Set **Voice Mode** to **Voice Cloning**.
   - Pick `my_voice.wav` as the reference file (click refresh if it's not listed).
   - Paste a paragraph of a script and click **Generate**.

3. Listen and tune:

   | Setting | Start at | If it sounds… |
   | --- | --- | --- |
   | **Exaggeration** (Original engine) | 0.5 | flat/robotic → raise to 0.6–0.7; over-acted → lower to 0.3–0.4 |
   | **CFG weight** | 0.5 | rushed → lower to 0.3–0.4 (slower, more deliberate); too slow → raise |
   | **Temperature** | 0.8 | unstable or odd words → lower to 0.6–0.7 |
   | **Speed factor** | 1.0 | adjust to taste (0.9–1.1) |
   | **Seed** | 42 | keep **one fixed number** so every video sounds the same |

4. When you like it, click **Save defaults** (saves to the server's `config.yaml`). The agent only sends the voice, seed, speed, and language; the other sliders come from these saved defaults.

5. If the clone doesn't sound like you, the fix is almost always a **better sample**: quieter room, closer mic, more expressive reading. Try a new recording before changing sliders.

**How it stays consistent across videos:** the agent always sends the same reference file (`LOCAL_TTS_VOICE`) and the same seed (`LOCAL_TTS_SEED`), and the server reuses its cached voice analysis. Long scripts are split into sentence chunks (`LOCAL_TTS_CHUNK_CHARS`) and joined into one audio track, so a 12-minute video works without timeouts.

---

## 10. Configure the agent (.env)

Open the `.env` file in the agent folder with Notepad:

```powershell
cd $HOME\Documents\youtube-automation-agent
notepad .env
```

The walkthrough created a short `.env` (your Gemini key itself is stored in `config\credentials.json`, so you won't see it in `.env`). If Notepad says the file doesn't exist, choose **Yes** to create it. In File Explorer, `.env` shows up with no name before the dot, or as type "ENV File"; turn on **View → Show → File name extensions** to see it clearly.

Add or change these lines:

```env
# --- Channel ---
CHANNEL_NAME=Nova Ifs
DEFAULT_AUTHOR=Nova Ifs
TARGET_AUDIENCE=Curious viewers 13-45 worldwide who love space, physics and mind-bending what-if scenarios

# --- Visuals: free stock footage with slow zooms ---
PEXELS_API_KEY=paste-your-pexels-key
# or, if you couldn't get a Pexels key:
# PIXABAY_API_KEY=paste-your-pixabay-key
VISUAL_SOURCE=stock
NASA_IMAGES=auto
STOCK_QUERY_HINT=space
VIDEO_MOTION_EFFECT=kenburns
VIDEO_PROVIDER=slideshow
VIDEO_ASPECT_RATIO=16:9

# --- Narration in your own voice (Chatterbox) ---
TTS_PROVIDER=local
LOCAL_TTS_URL=http://127.0.0.1:8004/v1
LOCAL_TTS_VOICE=my_voice.wav
LOCAL_TTS_SEED=42
# LOCAL_TTS_SPEED=1.0
# LOCAL_TTS_LANGUAGE=en
# LOCAL_TTS_CHUNK_CHARS=1500
# LOCAL_TTS_TIMEOUT_MS=600000

# --- News sources for space & science ---
NEWS_FEEDS=https://www.nasa.gov/feed/,https://www.space.com/feeds/all,https://www.universetoday.com/feed/
NEWS_MAX_AGE_DAYS=7

# --- Free-tier safety ---
AI_RATE_LIMIT_MAX_RETRIES=3
AI_RATE_LIMIT_BASE_MS=15000
GEMINI_SEARCH_GROUNDING=false

# --- Background music (optional, must be royalty-free) ---
# BGM_TRACK_PATH=C:\Users\you\Music\space-ambient.mp3
# BGM_VOLUME=0.16

# --- YouTube defaults ---
YOUTUBE_REGION=US
DEFAULT_PRIVACY_STATUS=private
```

What each setting does:

| Setting | Meaning |
| --- | --- |
| `TTS_PROVIDER=local` | Use your local voice server for narration. |
| `LOCAL_TTS_VOICE` | File name of your voice sample inside Chatterbox's `reference_audio` folder. |
| `LOCAL_TTS_VOICE_FILE` | Alternative: a full path to your sample; the agent uploads it to the server automatically. |
| `LOCAL_TTS_SEED` | Fixed number that keeps your voice consistent from video to video. |
| `LOCAL_TTS_CHUNK_CHARS` | How much text is sent per request. Lower (800) if narration times out. |
| `VISUAL_SOURCE=stock` | Use Pexels instead of AI images (free Gemini keys can't make images). |
| `VIDEO_MOTION_EFFECT=kenburns` | Slow pan/zoom on each image so the video feels alive. |
| `NEWS_FEEDS` | Comma-separated RSS/Atom feeds shown in **News & updates**. |
| `NEWS_MAX_AGE_DAYS` | Ignore stories older than this. |
| `AI_RATE_LIMIT_*` | How many times and how long to wait when Gemini says "too many requests". |
| `GEMINI_SEARCH_GROUNDING` | Live Google Search fact-checking. Needs a paid (billing-enabled) key; leave `false` on free. |
| `BGM_TRACK_PATH` | Background music file; it is automatically lowered when you speak. |
| `DEFAULT_PRIVACY_STATUS=private` | Uploads start as private so you can check them on YouTube first. |

Save the file. Settings in `.env` are read when the agent starts, so restart it after changes.

## 11. Start the agent and fill in Channel setup

Every time you work on videos:

1. Start the voice server: open PowerShell →
   ```powershell
   cd $HOME\Documents\Chatterbox-TTS-Server; .\start.bat
   ```
2. Start the agent in a **second** PowerShell window →
   ```powershell
   cd $HOME\Documents\youtube-automation-agent; npm start
   ```
3. Open **http://127.0.0.1:3456** in your browser.

The first time, open **Channel setup** (last item in the left menu) and fill it in:

| Field | Value |
| --- | --- |
| Channel name | Nova Ifs |
| Default format | Story |
| Channel goal | Turn real space science into gripping "What if…?" scenarios, explained step by step with real physics, so viewers learn without noticing. |
| Target audience | Curious viewers 13–45 worldwide, non-experts who love space, black holes, planets and "what would happen if" questions. |
| Brand voice | Calm, awe-filled, cinematic; simple words, real science, a little suspense |
| Timezone | Asia/Kolkata |
| Default call to action | Which "what if" should we explore next? Tell us in the comments and subscribe for a new universe every week. |
| Visual direction | Cinematic space imagery, deep blues and purples, slow zooms, starfields, planets, minimal on-screen text |
| Blocked topics or terms | flat earth, astrology, conspiracy, fake NASA leak, doomsday date, alien cover-up |
| Require approval before scheduling | On |
| Video provider | Local slideshow · no provider cost |
| Generation mode | Local slideshow only |

Click **Save channel setup**. Every agent now follows these rules.

Then open **Production readiness** to see which pieces are connected and what is still missing.

## 12. Make your first video

You have three ways to start a video:

### A. From the news (best for fresh topics)

1. Open **News & updates** → **Refresh feeds**.
2. Pick a story that can become a "What if" (for example *"NASA spots asteroid passing close to Earth"* → *"What if that asteroid hit Earth?"*).
3. Click **Create video from this**. The generator opens with the article loaded as a source.
4. Edit the topic into a "What if…?" question, then choose the options below and click generate.

### B. From your own idea

1. Click **+ Create video** (top of the dashboard).
2. Type the topic, for example: *What if Earth had rings like Saturn?*
3. Choose:
   - **Length:** Medium · 8–12 min (best for watch time) — or Short for a quick test.
   - **Format:** Story.
   - **Caption style:** Karaoke Bold or Clean Editorial for long videos; Kinetic Pop for Shorts.
4. Generate.

### C. Let the agent plan

1. Open **Autonomous operator**, write your mandate (for example *"Two What If space videos per week, based on real science and recent news"*), and start a run.
2. It plans topics from news, radar, and your history, and produces drafts. They all wait in **Pipeline** for your approval.

**What happens while it generates** (watch progress on the dashboard):

1. Research and outline (Gemini) → 2. script → 3. narration in your voice (Chatterbox; the GPU fan will spin up) → 4. stock visuals from Pexels → 5. FFmpeg assembly with captions → 6. thumbnail, title, description, tags → 7. Shorts.

A 10-minute video typically takes **10–30 minutes** on this laptop, mostly for narration and rendering. Files are saved to:

- `data\videos\` — long videos
- `data\shorts\` — Shorts
- `data\exports\` — export packs for TikTok, Reels, X, LinkedIn

**First-time tip:** make a **Short · 2–4 min** test video first to check your voice and visuals before doing long videos.

## 13. Review, approve, and publish

Open **Pipeline** and click the new video.

1. **Watch the whole video.** Check the voice, the visuals match what is being said, and captions are correct.
2. **Check the facts** in the Evidence Desk. Every claim should trace to a real source. Fix or remove anything you can't verify.
3. **Check the thumbnail** in the feed simulator (mobile + dark mode is how most people see it).
4. **Edit the title** if needed: start with "What If…", keep it under ~60 characters, one clear idea.
5. Confirm media rights (Pexels media is free to use) and fact review.
6. Choose: **Approve**, **Save**, **Regenerate** (a scene or the whole thing), or **Reject**.

Approved videos are scheduled in **Calendar & ideas** (if YouTube is connected) or you upload the MP4 manually.

**Manual upload in YouTube Studio:**

- Visibility: **Private** first → check → then **Public** or **Scheduled**.
- Category: **Science & Technology**. Audience: **No, it's not made for kids**.
- Upload captions: the `.srt` file next to the MP4.
- **Altered or synthetic content:** answer **Yes** if a video shows realistic AI-generated scenes that could be mistaken for real events. A cloned narration of your own voice over stock footage usually doesn't need it, but if in doubt, tick it.
- Best time for a global audience: **6–9 PM US Eastern** (about 4:30–7:30 AM IST)—use YouTube's scheduler.

## 14. Connect YouTube (optional)

Do this once you are happy with your videos and want automatic scheduling, analytics, and competitor radar.

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **YouTube Data API v3** and **YouTube Analytics API**.
3. Create an **OAuth 2.0 Client ID** of type **Desktop app**. Download the JSON and save it as `config\credentials.json` in the agent folder.
4. In **Google Auth Platform → Audience**, add the Google account that owns your channel as a **test user**.
5. Run `npm run walkthrough` again and complete the YouTube sign-in.
6. In the dashboard, open **Production readiness → Run verified check**.

While the Google app is in *Testing* mode, sign-in expires every 7 days; just run the walkthrough sign-in again.

## 15. Daily and weekly routine

**Each working session (about 1 hour):**

1. Start Chatterbox, then the agent.
2. **News & updates** → **Refresh feeds** → pick 1 story; or pick one idea from **Calendar & ideas**.
3. Generate → review → approve.
4. Post 1–2 Shorts cut from previous videos.

**Each week:**

- Aim for **1–2 long videos + 3–5 Shorts**. Consistent quality beats daily uploads.
- Check **Analytics** (retention: where do people leave?) and **Engagement** (comments asking for new "what ifs").
- Approve useful lessons the agent suggests; they shape future scripts.
- Check **Outlier radar** for "what if" videos that are breaking out right now.

**Starter topic list:** What if the Sun vanished? · What if you fell into a black hole? · What if Earth stopped spinning? · What if the Moon crashed into Earth? · What if Jupiter became a star? · What if we nuked Mars? · What if Earth had rings? · What if a rogue planet passed the Solar System? · What if you lived on Venus for a day? · What if the speed of light were 100 km/h?

## 16. Optional: Ollama as an offline backup

When Gemini's daily free quota runs out, you can keep writing scripts with a local model.

```powershell
winget install Ollama.Ollama
ollama pull qwen3:8b
```

`qwen3:8b` (~5 GB) fits your 6 GB GPU; `gemma3:4b` is faster and lighter. Don't use `llama3.3`—it needs ~43 GB. Switch provider with `npm run walkthrough` (choose Ollama), or back to Gemini later.

**Important:** don't run Ollama and Chatterbox on the GPU at the same time—6 GB isn't enough for both. Generate the script first, stop Ollama (`ollama stop qwen3:8b`), then generate narration.

## 17. Updating

```powershell
cd $HOME\Documents\youtube-automation-agent
git pull origin master
npm ci
```

Your `.env`, videos, and database are not touched by updates. To update Chatterbox, run `git pull` in its folder and start it with `.\start.bat`.

## 18. Getting a real video on the free stack (December 2026 update)

If your first run ended with a **PLACEHOLDER** video or a failed thumbnail, this section fixes it. It explains the update, the recommended settings, and how to try again.

### Step 1 — Update your install

Stop the agent first (press `Ctrl + C` in its window). Then, in PowerShell:

```powershell
cd D:\youtube-automation-agent      # or wherever you cloned it
git pull origin master
npm ci
```

- `git pull` downloads the fixes. Your `.env`, videos and database are kept.
- `npm ci` reinstalls packages to match the update. Deprecation warnings are normal.
- `npx playwright install chromium` is now **optional**. If it stalled for you before, skip it. Without Chromium, the agent draws slides and adds Ken Burns motion with FFmpeg alone.

### Step 2 — Use the free-stack `.env` settings

Open `.env` in the agent folder (Notepad is fine) and make sure these lines are present. Lines starting with `#` are optional.

```ini
# --- Visuals (free) ---
VISUAL_SOURCE=stock
PIXABAY_API_KEY=paste-your-pixabay-key
NASA_IMAGES=auto
STOCK_QUERY_HINT=space
VIDEO_PROVIDER=slideshow
VIDEO_MOTION_EFFECT=kenburns
# SLIDESHOW_RENDERER=ffmpeg
# IMAGE_SEGMENT_SECONDS=8

# --- Narration in your own voice (Chatterbox) ---
TTS_PROVIDER=local
LOCAL_TTS_URL=http://127.0.0.1:8004/v1
LOCAL_TTS_VOICE=my_voice.wav
LOCAL_TTS_MODEL=chatterbox
```

| Setting | What it does |
| --- | --- |
| `VISUAL_SOURCE=stock` | Uses free stock photos and clips instead of AI images, and skips the paid Gemini image call completely. |
| `PIXABAY_API_KEY` | Your free Pixabay key. Use `PEXELS_API_KEY` instead (or as well) if you have one. |
| `NASA_IMAGES=auto` | Adds real NASA photos (free, no key) for space topics. `true` = always, `false` = off. |
| `STOCK_QUERY_HINT=space` | Keeps stock searches on space imagery, so "a train to the stars" gets stars, not a bullet train. Leave it empty to auto-detect from the topic. |
| `VIDEO_PROVIDER=slideshow` | Builds the video locally from photos, clips and your narration. Free; no paid video AI. |
| `VIDEO_MOTION_EFFECT=kenburns` | Slow zoom and pan on every photo so the video never looks static. `static` turns it off. |
| `SLIDESHOW_RENDERER` | `auto` (default) uses Chromium if installed, otherwise FFmpeg. `ffmpeg` always skips the browser. |
| `IMAGE_SEGMENT_SECONDS` | The longest a photo stays on screen (default 8). Lower values such as 6 feel faster-paced. |
| `TTS_PROVIDER=local` | Sends narration to your local voice server instead of a paid one. |
| `LOCAL_TTS_URL` | Address of Chatterbox. Keep it as shown. |
| `LOCAL_TTS_VOICE` | The name of your voice sample in Chatterbox's `reference_audio` folder. Case-sensitive. |
| `LOCAL_TTS_MODEL=chatterbox` | Labels the voice engine in the logs. It is set automatically when the voice is a `.wav` file. |

Save the file and start the agent again (`npm start`).

### Step 3 — Understand thumbnails (why AI thumbnails failed)

Gemini's **image** models (such as `gemini-3.1-flash-image`) are **not included in the free tier**. A free key answers with `429 RESOURCE_EXHAUSTED … limit: 0`, which means your key has zero image quota, not that you sent too many requests. Waiting won't help; only a billing-enabled key would.

The agent now handles this for you:

1. If `VISUAL_SOURCE=stock` is set, it doesn't try Gemini images at all.
2. Otherwise it tries once. After the first `limit: 0` answer it stops calling Gemini for images until you restart the agent.
3. It then builds a **free 1280×720 thumbnail**: it picks the best stock or NASA photo for the title, darkens the left side, and writes the title in big white and yellow capital letters with a black outline. If no photo is found, it uses a deep-space gradient background.
4. A placeholder thumbnail is never uploaded. A thumbnail problem never turns your video into a placeholder.

You can replace the thumbnail in YouTube Studio any time. A custom one made in Canva often gets more clicks.

### Step 4 — Make sure Chatterbox uses your GPU

Narration should take well under a minute per chunk on the RTX 4050. If each chunk takes **several minutes**, Chatterbox is running on the CPU. Check:

1. **Run this command** in the Chatterbox folder (with Chatterbox stopped):

   ```powershell
   cd $HOME\Documents\Chatterbox-TTS-Server
   .\python_embedded\python.exe -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
   ```

   Expected output:

   ```text
   True NVIDIA GeForce RTX 4050 Laptop GPU
   ```

   If you see `False`, or an error, the CPU version of PyTorch was installed. Update your NVIDIA driver (GeForce Experience or nvidia.com), delete the Chatterbox folder, clone it again, and choose **NVIDIA GPU (CUDA)** when `start.bat` asks.
2. **Check `config.yaml`** in the Chatterbox folder. Find the `device` setting (under `tts_engine`) and make sure it says `auto` or `cuda`, not `cpu`. Save and restart Chatterbox.
3. **Watch the console** when Chatterbox starts. It should mention `cuda`. While a video is being narrated, Task Manager → Performance → GPU should show activity.

The agent's log shows each chunk as it runs, for example `Local TTS chunk 2/4 done in 38.2s`, so you can see the speed straight away.

### Step 5 — Re-run the failed video

1. Start **Chatterbox** (`.\start.bat`) and wait for the web UI at http://127.0.0.1:8004.
2. Start the agent (`npm start`) and open the dashboard.
3. Open **Pipeline** and click the failed video.
4. Click **Regenerate**. This runs the whole production again with the new code and settings. To redo just one part, use **Regenerate scene** or **Regenerate narration only** on that scene.
5. Or click **+ Create video** and enter the same topic again.
6. When it finishes, the video should no longer show a PLACEHOLDER warning. Watch it, then **Approve & schedule** or download the MP4 from `data\videos\`.

### Errors you may have seen

| Error in the log | What it means | Fix |
| --- | --- | --- |
| `429 RESOURCE_EXHAUSTED` … `limit: 0` (image or thumbnail) | Your free Gemini key has no image quota. | Nothing to fix. The agent now uses free stock/NASA thumbnails. Set `VISUAL_SOURCE=stock` to skip the attempt. |
| `429` on **text** (script) generation | You hit the free per-minute or daily text limit. | Per-minute limits retry automatically. A daily limit resets at about 1:30 PM IST; make 1–2 videos per day. |
| FFmpeg `Input link in0:v0 parameters (size 1920x1080, SAR …) do not match` | Stock photos and clips of different shapes couldn't be joined. | Fixed in this update (`git pull`). Every clip and photo is now cropped to 1920×1080 first. |
| `browserType.launch: Executable doesn't exist … headless_shell` | Playwright's Chromium isn't installed. | No longer needed: the agent switches to FFmpeg slides. Or set `SLIDESHOW_RENDERER=ffmpeg` to skip it entirely. |
| `PLACEHOLDER assets` / video marked simulated | A step couldn't produce real media, so the agent used a stand-in that can't be approved or uploaded. | After updating, read the earlier lines of the log to see which step failed (usually one of the errors above). Fix it, then **Regenerate**. |
| `getaddrinfo ENOTFOUND youtube.googleapis.com` or `fetch failed` | The laptop couldn't reach the internet or Google at that moment (Wi-Fi drop, VPN, firewall, DNS). | Check your connection; turn the VPN off or on; try again. YouTube connection is optional. Videos still render without it, and only upload or analytics steps need it. |
| Narration chunk takes 3+ minutes | Chatterbox is running on the CPU. | Follow Step 4. Also close Ollama, games and heavy browser tabs. |
| Photos don't match the topic | Search words were too generic. | Set `STOCK_QUERY_HINT=space` and `NASA_IMAGES=auto`. |
| Thumbnail is just text on a blue background | No stock photo matched the title (older versions stopped there). | Update, then click **📸 New photo thumbnails** in review. It uses photos and frames from the video. |

## 19. Autopilot, Shorts, captions, thumbnails and cleanup (2027 update)

This update makes the agent run the channel for you while you stay in control. After `git pull` and `npm ci`, restart the agent (`Ctrl+C`, then `npm start`).

### Step 1 — Recover a stuck or interrupted video

A video that stayed on **RUNNING** for hours (for example stuck at step 4 after "Hybrid timeline…") can be recovered:

1. Stop the agent with `Ctrl+C` and start it again with `npm start`. On start, any job that was still "running" is marked **Interrupted**.
2. Open **Overview → Generation jobs**. Next to the interrupted job, pick the stage to resume from (usually **production**) and click **Resume**. Saved script, narration and images are reused.
3. Every FFmpeg step now has a hard time limit and progress logging. If the hybrid render stalls, it is killed and the agent falls back to the FFmpeg-only Ken Burns slideshow, so you still get a real MP4. You can force a global limit with `FFMPEG_TIMEOUT_MS` (milliseconds; `0` keeps the per-step defaults).
4. The final MP4 always contains the narration audio. If an old item in `data\videos` has no sound, click **Regenerate** on it.

### Step 2 — Captions: sidecar vs burned in

| Type | What it is | When it's used |
| --- | --- | --- |
| Sidecar `.srt` | A separate caption file uploaded to YouTube as a caption track (viewers can turn it on/off, and YouTube indexes it for search). | Always, for every upload. |
| Burned-in | Big stylised words drawn onto the video itself. | On by default for Shorts, off for long videos. |

Set `BURN_CAPTIONS=true` to burn captions into long videos too, or `BURN_CAPTIONS=false` to never burn them.

### Step 3 — Clickable, honest thumbnails (free)

- The script step now writes **packaging** at the same time as the script: title, a 2–4 word thumbnail text (for example `TIME STOPS?`) and a hook. The title, thumbnail, first 15 seconds and description all make the same promise, and the script must pay it off.
- Without paid AI images, the agent builds **3 free thumbnail variants** on a real photo: big yellow/white text, a red circle-and-arrow, and a red banner. The photo comes from stock/NASA searches (title, thumbnail text, then `STOCK_QUERY_HINT` or "galaxy nebula stars" for space topics) or, if none is found, from the most colourful, high-contrast frames of your finished video. You no longer get a plain blue/orange background when a real video exists.
- In the review window, click the variant you like under the video preview. That thumbnail is uploaded. Set `THUMBNAIL_VARIANTS=1` if you only want one.
- Older videos with a plain background: open them in review and click **📸 New photo thumbnails**, then pick a variant.

### Step 4 — Shorts from every long video

After each long video renders, the agent cuts **2–3 Shorts** (`SHORTS_PER_VIDEO`, default 3):

- 30–59 second "cliffhanger" moments that tease the answer, 1080×1920 vertical, captions burned in, and a "Full video ↑" hook.
- Each Short's description contains the long video's link, and a comment with the link is posted when the Short goes live (`SHORTS_LINK_COMMENT=false` turns this off).
- Shorts only publish **after the long video is live** (so the link exists), one per day (`SHORTS_STAGGER_HOURS=24`).
- Use **⚡ Make Shorts (auto cliffhangers)** in the review window to make them for older videos. `SHORTS_AUTO=false` turns automatic Shorts off.

Two things YouTube's API does not allow, so do them by hand in YouTube Studio (about 30 seconds per Short):

1. **Pin the link comment:** Studio → Comments → the Short's comment → ⋮ → **Pin**.
2. **Related video:** Studio → Content → Shorts → open the Short → **Related video** → choose the long video → Save. This adds a tappable link on the Short.

### Step 5 — Videos from the news, with NASA references

- Topics from **News & updates** and **Autopilot** carry their source article. Before writing, the agent reads the article (and, for space topics, up to two matching NASA pages, such as science.nasa.gov pages on black holes, Mars or exoplanets) and writes the script from those facts.
- The YouTube description gets a **📚 SOURCES & FURTHER READING** block with the article and NASA links, so viewers can read the full information.
- `DESCRIPTION_NASA_LINKS=false` removes NASA links; `SOURCE_INGEST_ENABLED=false` stops reading articles (faster, but less accurate).

### Step 6 — Set up Autopilot

Autopilot finds hot topics, lets you approve them, and makes the videos on a schedule. It is **OFF** by default so you can test by hand first.

1. Open **Autopilot** in the left menu.
2. Click **Use Space channel preset**. It sets:
   - niche: Space & science "What if" explainers;
   - sources: News feeds, NASA (picture of the day) and evergreen "What if" ideas;
   - **3 long videos per week, Monday, Wednesday and Saturday at 19:00** (your laptop's time; 7 PM is prime time for an Indian/global audience);
   - 3 Shorts per long video, at most 1 video per day (safe for the free Gemini quota);
   - **Require topic approval** on, **Auto-generate approved topics** on, minimum score 55.
3. Change anything you like (days, time, videos per week) and click **Save**.
4. Click **Find hot topics now**. Topics appear under **Topics to approve** with a score and source. Click **Approve** on the ones you like (or **Reject**); **Generate now** makes one immediately.
5. Turn the **Autopilot OFF/ON** switch to **ON**.

From then on, every 10 minutes (`AUTOPILOT_TICK_MS`) it checks whether a slot is due, refreshes the topic list about once a day, and generates the best approved topic. **Publishing still needs your approval**: finished videos wait in **Pipeline** for **Approve & schedule**. Videos upload with `DEFAULT_PRIVACY_STATUS` from `.env` (`private` until you trust it).

The laptop and the agent must be running at the scheduled time. A missed slot runs the next time the agent is on that day.

`NASA_API_KEY` is optional. The built-in `DEMO_KEY` allows about 30 requests an hour, which is plenty; a free personal key is available at https://api.nasa.gov.

### Step 7 — When Gemini is busy: automatic fallbacks

If the main model (`gemini-4-hydrogen`) answers `503 high demand`, `429`, or the network drops, the agent:

1. Retries with increasing waits (`AI_TRANSIENT_MAX_RETRIES=3`), with a 90-second limit per request (`AI_REQUEST_TIMEOUT_MS`).
2. Tries the fallback Gemini models in `GEMINI_FALLBACK_MODEL` (default `gemini-3.8-flash,gemini-3.5-flash-lite`).
3. Uses your local **Ollama** model as a last resort. It picks the best installed model that fits your 6 GB GPU (`OLLAMA_MAX_MODEL_GB=6.5`).

Install a suitable model once:

```powershell
ollama pull qwen3:8b
```

(`llama3.1:8b` or `gemma3:4b` also work.) **Do not** set `OLLAMA_MODEL` in `.env`: that makes Ollama the main model instead of the backup.

**Can the fallbacks charge you?** Not on a free key. A Google AI Studio key without billing enabled cannot be charged; when the free quota runs out it just returns `429`, and the agent moves on to the next fallback. Ollama runs on your laptop and is free.

For **every** run (manual, scheduled and Autopilot), if every model fails, the job stops at the script step with a clear reason instead of producing a generic template video. Fix the cause, then press **Resume**. Set `ALLOW_TEMPLATE_SCRIPTS=true` only for testing (see "No more template scripts" below).

### Step 8 — Video defaults are saved

The **Create video** form and the **Channel setup** video settings (provider, visual source, format, length, voice and so on) are now saved on the server and in your browser, so they survive page reloads and restarts.

Settings in `.env` still win: if `.env` contains `VIDEO_PROVIDER`, `VIDEO_GENERATION_MODE` or `VIDEO_CLIP_DURATION`, the dashboard can't change them. Remove those lines to control them from the dashboard.

### Step 9 — Free up disk space

- **Delete** in the review window removes the content and all its local files (video, narration, scene audio, images, thumbnails, captions, Shorts).
- **Channel setup → Disk cleanup → Clean up now** first shows what it would delete and how many MB it frees, then asks you to confirm.
- Automatic cleanup runs once a day. It removes files of **rejected, failed and placeholder** videos older than `CLEANUP_REJECTED_AFTER_DAYS` (default 3), unused leftovers, and stock-cache files older than `STOCK_CACHE_MAX_DAYS` (default 30). Turn it off with `CLEANUP_ENABLED=false`.
- **Approved, scheduled and published videos are never touched.**
- From PowerShell:

```powershell
npm run cleanup               # shows what would be deleted
npm run cleanup -- --apply    # deletes it
```

### New `.env` settings (all optional)

```ini
# Reliability
# AI_REQUEST_TIMEOUT_MS=90000
# AI_TRANSIENT_MAX_RETRIES=3
# GEMINI_FALLBACK_MODEL=gemini-3.8-flash,gemini-3.5-flash-lite
# OLLAMA_FALLBACK_MODEL=auto
# OLLAMA_MAX_MODEL_GB=6.5
# ALLOW_TEMPLATE_SCRIPTS=false
# FFMPEG_TIMEOUT_MS=0

# Captions, Shorts, thumbnails
# BURN_CAPTIONS=
# SHORTS_AUTO=true
# SHORTS_PER_VIDEO=3
# SHORTS_STAGGER_HOURS=24
# SHORTS_LINK_COMMENT=true
# THUMBNAIL_VARIANTS=3

# Autopilot and sources
# AUTOPILOT_TICK_MS=600000
# NASA_API_KEY=DEMO_KEY
# DESCRIPTION_NASA_LINKS=true
# SOURCE_INGEST_ENABLED=true

# Cleanup
# CLEANUP_ENABLED=true
# CLEANUP_REJECTED_AFTER_DAYS=3
# STOCK_CACHE_MAX_DAYS=30
```

### Video quality: narration, visuals, research and Shorts captions

After `git pull` and `npm ci`, restart the agent. Then generate a new video; old videos are not re-rendered automatically.

- **End screen only at the end.** The "Thanks for watching / Subscribe" slide is only added as the last slide. Stock footage tagged subscribe, end screen, like-button and similar is never picked.
- **Narration reads naturally.** Before text goes to Chatterbox, it is rewritten for speech. For example, "Dec. 16, 2026" becomes "December sixteenth, twenty twenty-six", "7.66 km/s" becomes "seven point six six kilometers per second", and "ISS" becomes "International Space Station". Symbols such as %, ±, °C and & are spoken too. Captions keep the normal written form. Narration never reads "Section 1:" headings. Speed is capped at 1.05x (`TTS_MAX_SPEED`).
- **Visuals follow the script.** The narration is split into 3–7 second beats. Each beat gets its own search terms from what is being said at that moment. Gemini or Ollama improves those terms in one call.
  - The app searches Pixabay, Pexels and NASA together. It never uses the same clip or photo twice in one video.
  - It mixes clips (`VISUAL_CLIP_RATIO`) with stills that use six different Ken Burns moves.
  - Numbers in the narration, such as "4.24 light-years", appear as a lower-third callout.
  - Longer videos automatically use more assets (up to `VISUAL_MAX_ASSETS`).
- **Deeper research.** For every topic, including news items, the app adds up to `DEEP_RESEARCH_MAX_SOURCES` background sources:
  - Wikipedia summaries;
  - web results, ranked so NASA, ESA, journals and science outlets come first.

  Together with the news article and NASA pages, these sources are read and given to the script writer. The script follows a documentary arc: hook → context → how/why → surprising facts → implications → open questions → payoff. If a draft repeats the title or its own sentences, it is rewritten once. All sources are listed under "Sources & further reading" in the description.
- **Shorts captions.** Caption timing is measured from the Short's actual audio, so captions keep pace with the voice and stay blank during pauses. Each caption shows at most two lines of about 18 characters. The font shrinks when a long word needs it. Captions sit in the lower-middle of the frame, above YouTube's buttons and title area.

New optional settings (defaults are already good): `TTS_NORMALIZE`, `TTS_MAX_SPEED`, `VISUAL_BEATS`, `VISUAL_MIN_SHOT_SECONDS`, `VISUAL_MAX_SHOT_SECONDS`, `VISUAL_MAX_ASSETS`, `VISUAL_CLIP_RATIO`, `VISUAL_QUERY_AI`, `VISUAL_CALLOUTS`, `DEEP_RESEARCH`, `DEEP_RESEARCH_MAX_SOURCES`, `SCRIPT_MAX_TOKENS`, `SCRIPT_REPETITION_CHECK`, `SHORTS_CAPTION_MAX_CHARS`, `SHORTS_CAPTION_ALIGN`. See `.env.example`.

### No more template scripts ("this section covers…")

Older videos sometimes narrated lines like "This section covers…". That was the **template script**, used when Gemini failed. It is now off for every video:

1. The writer tries Gemini, then the fallback Gemini models, then your local **Ollama** model.
2. Ollama writes the script **section by section** (outline first, then each section), so even an 8B model such as `qwen3:8b` produces a full documentary script.
3. Every script gets a **substance check** before anything is rendered:
   - enough words for the target length (`SCRIPT_MIN_WORDS_PER_MINUTE`, default 100);
   - enough concrete facts: numbers, dates and names (`SCRIPT_MIN_FACT_RATIO`, default 0.25);
   - no filler like "this section covers", "in this section", "let's explore", "we will discuss";
   - no heading-only sections.
4. A failing script is rewritten once with the research facts added. If it still fails, the job stops with **"Script failed the substance check"** and nothing is rendered.
5. If no AI writer works at all, the job stops with **"AI writer unavailable — Resume later or start Ollama"**. It keeps its progress; press **Resume** later.

The review window shows where the script came from and its score, for example `Script: Google Gemini · gemini-4-hydrogen · Substance 86/100 ✓`.

Keep Ollama ready as the backup:

```powershell
ollama pull qwen3:8b
ollama serve      # or just start the Ollama app
```

`ALLOW_TEMPLATE_SCRIPTS=true` (old name `AUTOMATION_ALLOW_TEMPLATE_CONTENT`) brings back template scripts. Use it only for testing.

### "fetch failed" errors and network checks

Many "fetch failed" errors for Gemini, NASA and Pixabay at the same time mean a network or DNS problem, not quota. Logs now show the real reason, for example `fetch failed (ENOTFOUND pixabay.com)` or `(SELF_SIGNED_CERT_IN_CHAIN …)`.

Check your connection:

```powershell
npm run doctor:network
```

It tests DNS and HTTPS for Gemini, NASA, Pixabay, Pexels and YouTube and prints hints. The same check appears in the dashboard **Checks** list as "Internet & DNS".

What the agent does now:

- **Pauses instead of guessing.** If the network is down while writing the script, the job stops with "Network unreachable — job paused". Run the doctor, fix the connection, then press **Resume**.
- **Limits bursts.** At most 3 stock/NASA requests run at once (`STOCK_MAX_CONCURRENCY`), and `429`/`5xx`/connection resets are retried with backoff.
- **Prefers working connections.** Node tries IPv4 and IPv6 together (`NODE_AUTO_SELECT_FAMILY=true`). If IPv6 is broken on your network, set `NODE_DNS_IPV4_FIRST=true`.
- **Supports proxies.** Set `HTTPS_PROXY` / `HTTP_PROXY` (and `NO_PROXY=localhost,127.0.0.1`) if your network needs a proxy. Run `npm ci` after updating so the proxy helper is installed.
- **Corporate HTTPS inspection.** `SELF_SIGNED_CERT_IN_CHAIN` means a work network or antivirus is intercepting HTTPS. Use your personal network, or point `NODE_EXTRA_CA_CERTS` at your company's root certificate (`.pem`).

## 20. Troubleshooting

| Problem | Fix |
| --- | --- |
| `npm` "running scripts is disabled" | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `npm.cmd`. |
| Narration fails with **404** | `my_voice.wav` isn't in Chatterbox's `reference_audio` folder, or the name in `LOCAL_TTS_VOICE` differs (it's case-sensitive). |
| Narration fails with connection refused | Chatterbox isn't running. Start `.\start.bat` and check http://127.0.0.1:8004. |
| Narration times out / CUDA out of memory | Close games, browsers with many tabs, and Ollama. Set `LOCAL_TTS_CHUNK_CHARS=800`, or switch Chatterbox to the Turbo engine. |
| Voice doesn't sound like me | Re-record the sample (quieter room, closer mic, more expressive). Keep 10–20 s. |
| Voice changes between videos | Set `LOCAL_TTS_SEED` and keep the same reference file; save defaults in the Chatterbox UI. |
| `429` / `RESOURCE_EXHAUSTED` | Per-minute limits are retried automatically. A daily limit means wait for the reset (about 1:30 PM IST), or switch to Ollama. |
| Slides are plain coloured backgrounds | `PEXELS_API_KEY` (or `PIXABAY_API_KEY`) missing or wrong. |
| News view shows a feed warning | That feed is temporarily down or blocked; others still load. Remove it from `NEWS_FEEDS` if it keeps failing. |
| Missing `sqlite3` binding after updating Node | `npm rebuild sqlite3`. |
| Dashboard won't open | Check the agent window for errors; make sure nothing else uses port 3456. |
| YouTube sign-in `Error 403: access_denied` | Add your channel's Google account as a test user (section 14). |
| "Thanks for watching / Subscribe" animation at the start | Update (`git pull`); end-screen stock footage is now blocked and the hook is no longer used as a search query. |
| Voice reads "Dec." and stops, or says symbols oddly | Update; keep `TTS_NORMALIZE=true`. Check the `_narration.txt` text if a word is still read wrong. |
| Same clips again and again / visuals don't match | Update; keep `VISUAL_BEATS=true`. Add both `PIXABAY_API_KEY` and `PEXELS_API_KEY` for a bigger pool. |
| Script repeats the headline | Update; keep `DEEP_RESEARCH=true` and `SCRIPT_REPETITION_CHECK=true`. Look for "Deep research found…" in the log. |
| Shorts voice too fast / captions off-screen or late | Update; remove any `LOCAL_TTS_SPEED` above 1.05, keep `SHORTS_CAPTION_ALIGN=true`, and lower `SHORTS_CAPTION_MAX_CHARS` to 16 if lines still feel wide. |
| Narration says "this section covers…" / reads headings only | That was the old template script. Update; template scripts are now off. Keep Ollama running as a backup. |
| "AI writer unavailable — Resume later or start Ollama" | Gemini quota or outage and no Ollama. Start Ollama (`ollama pull qwen3:8b`) or wait for the quota reset, then **Resume**. |
| "Script failed the substance check" | The AI wrote too little real information twice. **Resume** to try again, or pick a topic with more source material. |
| "Network unreachable — job paused" | Run `npm run doctor:network`, fix the connection, then **Resume**. |
| `fetch failed (ENOTFOUND …)` / `getaddrinfo ENOTFOUND` | DNS can't find the site: check Wi-Fi, VPN or proxy. Try `NODE_DNS_IPV4_FIRST=true`, or change DNS to 1.1.1.1 / 8.8.8.8. |
| `SELF_SIGNED_CERT_IN_CHAIN` / certificate errors | A work network or antivirus inspects HTTPS. Use a personal network or set `NODE_EXTRA_CA_CERTS`. |
| Many `ECONNRESET` / `UND_ERR_CONNECT_TIMEOUT` during stock search | Lower `STOCK_MAX_CONCURRENCY` to 2; requests are retried automatically. |

## 21. Rules and good practice

- **Use only your own voice** (or one you have written permission to use).
- **Use only media you have the rights to.** Pexels is free to use; background music must be royalty-free (for example the YouTube Audio Library).
- **Avoid "mass-produced" content.** YouTube can demonetise channels that upload repetitive, template-like videos. Edit every script, add your own angle, and vary structure, titles, and visuals.
- **Be accurate.** Space "what if" videos are speculative, but the science behind them should be real. Use the Evidence Desk and say clearly when something is a hypothetical.
- **Disclose realistic synthetic content** with YouTube's "altered or synthetic content" setting when it applies.
- **Keep your keys private.** Never share `.env` or `config\credentials.json`, and never commit them to Git.
