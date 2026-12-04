# Windows local setup

This guide sets up a faceless channel on one Windows laptop:

- **Text:** a free Google Gemini key, with an optional local Ollama model as backup.
- **Narration:** your own cloned voice from a local [Chatterbox-TTS-Server](https://github.com/devnen/Chatterbox-TTS-Server).
- **Visuals:** free Pexels stock B-roll with local Ken Burns motion.

On a personal laptop with admin rights, the [complete setup and usage guide](complete-setup-guide.md) is easier to follow and covers voice recording in detail.

It was written for a laptop with an NVIDIA RTX 4050 (6 GB VRAM), 24 GB RAM, and a recent Intel CPU. Every step works without administrator rights.

> **Work laptop?** Check your employer's IT policy before installing tools or running servers on a managed device. The steps below install only into your user profile, but policy may still forbid them.

## 1. Install Node.js without admin rights

The `.msi` installer needs admin rights. Use the portable zip instead:

1. Download the **Windows x64 zip** (not the `.msi`) of the current LTS from [nodejs.org/en/download](https://nodejs.org/en/download).
2. Extract it to `%LOCALAPPDATA%\nodejs-portable`, so `node.exe` sits at, for example, `%LOCALAPPDATA%\nodejs-portable\node-v24.x.x-win-x64\node.exe`.
3. Add that folder to **your** PATH (no admin needed). In PowerShell, replacing the folder name with yours:

   ```powershell
   $node = "$env:LOCALAPPDATA\nodejs-portable\node-v24.x.x-win-x64"
   $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
   [Environment]::SetEnvironmentVariable('Path', "$node;$userPath", 'User')
   ```

4. Close and reopen PowerShell, then check: `node -v` and `npm -v`.

If PowerShell says `npm.ps1 cannot be loaded because running scripts is disabled`, either call `npm.cmd` instead of `npm`, or allow local scripts for your user only:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## 2. Get the code and install dependencies

```powershell
git clone https://github.com/<you>/youtube-automation-agent.git
cd youtube-automation-agent
npm ci
```

On a corporate network that inspects HTTPS traffic, downloads fail with `self-signed certificate in certificate chain`. Tell Node to trust the Windows certificate store, then retry:

```powershell
$env:NODE_OPTIONS = '--use-system-ca'
npm ci
```

Add `NODE_OPTIONS=--use-system-ca` to your user environment variables if you need it every time (the app's own feed and API requests need it too).

If `npm test` later reports a missing `sqlite3` binding, run `npm rebuild sqlite3`.

FFmpeg is bundled through `ffmpeg-static`. If it is missing, download a Windows build (for example the "essentials" zip from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/)), extract it under your user folder, and set `FFMPEG_PATH` to its `bin\ffmpeg.exe`.

## 3. Text: free Gemini key

1. Create a key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Run `npm run walkthrough`, choose **Google Gemini**, and paste the key. Skip YouTube for now.

**Free-tier limits.** Flash-class models allow only a few requests per minute and a small daily quota (see [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits); daily quotas reset at midnight Pacific). One video uses several text calls, so expect roughly **2–5 videos per day**. The app waits and retries automatically when it hits a per-minute limit (`AI_RATE_LIMIT_MAX_RETRIES`, `AI_RATE_LIMIT_BASE_MS`). When the daily quota is used up, wait for the reset or switch to Ollama.

Leave `GEMINI_SEARCH_GROUNDING` off on a free key: Google Search grounding needs billing enabled.

Free Gemini keys also cannot generate images. That's fine: with a Pexels key the app uses stock photos instead. Set `VISUAL_SOURCE=stock` to skip the image attempt entirely.

### Optional: Ollama as a local backup

Ollama's installer installs per user. Install it from [ollama.com/download](https://ollama.com/download), then pull a model that fits 6 GB of VRAM:

```powershell
ollama pull qwen3:8b      # ~5 GB, good default for a 6-8 GB GPU
# or: ollama pull gemma3:4b   (~3 GB, faster, lighter)
```

Avoid `llama3.3` on a laptop—it is a 70B model that needs ~43 GB. Pick Ollama in `npm run walkthrough` to use it. Don't run Ollama and Chatterbox on the GPU at the same time on a 6 GB card; generate the script first, then narration.

## 4. Narration in your own voice (Chatterbox)

1. **Record a voice sample:** 10–20 seconds of clean speech, one speaker, no music, in a quiet room. Save it as `my_voice.wav`. Only clone a voice you own or have permission to use.
2. **Install Chatterbox-TTS-Server** by following its [README](https://github.com/devnen/Chatterbox-TTS-Server). It needs Python 3.10. Without admin rights, either use the user-only Python installer from [python.org](https://www.python.org/downloads/) ("Install for me only", untick "for all users"), or use the server's Windows `start.bat` launcher, which offers a portable mode. Choose the NVIDIA (CUDA) option so it runs on the RTX 4050.
3. **Start the server.** It listens on `http://127.0.0.1:8004`; open that URL in a browser to check it works.
4. **Add your voice:** copy `my_voice.wav` into the server's `reference_audio\` folder (or upload it in the server's web UI).
5. **Point the agent at it** in `.env`:

   ```env
   TTS_PROVIDER=local
   LOCAL_TTS_URL=http://127.0.0.1:8004/v1
   LOCAL_TTS_VOICE=my_voice.wav
   LOCAL_TTS_SEED=42
   # Optional
   # LOCAL_TTS_VOICE_FILE=C:\Users\you\Music\my_voice.wav   # upload automatically instead of copying
   # LOCAL_TTS_SPEED=1.0
   # LOCAL_TTS_LANGUAGE=en
   # LOCAL_TTS_CHUNK_CHARS=1500
   # LOCAL_TTS_TIMEOUT_MS=600000
   ```

`TTS_PROVIDER=local` makes the agent use Chatterbox even though a Gemini key is configured. A fixed `LOCAL_TTS_SEED` keeps the voice consistent between videos. Long scripts are split into sentence chunks and joined with FFmpeg, so a 10-minute video doesn't hit a single-request timeout. A 404 error means the server cannot find the voice file named in `LOCAL_TTS_VOICE`.

## 5. Visuals: Pexels B-roll

1. Get a free key at [pexels.com/api](https://www.pexels.com/api/).
2. Add it to `.env`:

   ```env
   PEXELS_API_KEY=your-key
   VIDEO_MOTION_EFFECT=kenburns
   VISUAL_SOURCE=stock
   ```

Video rendering stays local (`VIDEO_PROVIDER=slideshow`, the default), so it costs nothing.

## 6. Run it

```powershell
npm start
```

Open [http://127.0.0.1:3456](http://127.0.0.1:3456). Then:

1. Open **News & updates** to see fresh AI, tech, and science headlines from the last week.
2. Click **Create video from this** on a story. The generator opens with the article ingested, so the script and Evidence Desk cite the real source.
3. Review the production in Review Studio before connecting YouTube (see [Step 2 in the README](../README.md#step-2-optional-connect-youtube-for-auto-scheduling--analytics)).

To follow different sources, set `NEWS_FEEDS` to a comma-separated list of RSS/Atom URLs. Some networks block certain feeds; blocked feeds show as warnings in the News view and the rest still load.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `self-signed certificate in certificate chain` | Set `NODE_OPTIONS=--use-system-ca` (step 2). |
| `npm.ps1 cannot be loaded` | Use `npm.cmd`, or `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| `429` / `RESOURCE_EXHAUSTED` from Gemini | Per-minute limits are retried automatically; a daily limit means waiting for the reset or using Ollama. |
| Narration fails with 404 | The voice file named in `LOCAL_TTS_VOICE` is not in Chatterbox's `reference_audio\` folder. |
| Narration times out | Lower `LOCAL_TTS_CHUNK_CHARS` (e.g. 800) or raise `LOCAL_TTS_TIMEOUT_MS`. Close other GPU apps. |
| Slides are plain gradients | Add `PEXELS_API_KEY`; free Gemini keys cannot generate images. |
