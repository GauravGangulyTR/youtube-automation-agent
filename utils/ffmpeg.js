const { execFile, spawn } = require('child_process');
const fs = require('fs');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

let cachedPath = null;

/**
 * Resolve the FFmpeg binary to use, in order of preference:
 * 1. FFMPEG_PATH environment variable
 * 2. Bundled binary from the optional ffmpeg-static package
 * 3. `ffmpeg` on the system PATH
 */
function getFFmpegPath() {
  if (cachedPath) {
    return cachedPath;
  }

  if (process.env.FFMPEG_PATH) {
    cachedPath = process.env.FFMPEG_PATH;
    return cachedPath;
  }

  try {
    cachedPath = require('ffmpeg-static');
  } catch (error) {
    cachedPath = null;
  }

  cachedPath = cachedPath || 'ffmpeg';
  return cachedPath;
}

async function checkFFmpeg() {
  try {
    await execFileAsync(getFFmpegPath(), ['-version']);
    return true;
  } catch (error) {
    return false;
  }
}

const STDERR_TAIL_BYTES = 64 * 1024;

function parseFFmpegTime(text) {
  const matches = String(text || '').match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g);
  if (!matches) return null;
  const last = matches[matches.length - 1].match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
}

function defaultTimeoutMs() {
  const configured = Number(process.env.FFMPEG_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 0;
}

/**
 * Run FFmpeg without ever hanging the pipeline:
 * - `-nostdin` so FFmpeg never waits on a console that nobody types into;
 * - stderr is streamed (only the tail is kept) instead of buffered, so long
 *   renders cannot overflow execFile's maxBuffer;
 * - an optional hard timeout (options.timeoutMs or FFMPEG_TIMEOUT_MS) kills
 *   the process and rejects with code FFMPEG_TIMEOUT;
 * - options.onProgress(seconds) receives the encoded timestamp.
 */
function runFFmpeg(args, options = {}) {
  const finalArgs = args[0] === '-nostdin' ? args : ['-nostdin', ...args];
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : defaultTimeoutMs();
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(getFFmpegPath(), finalArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let lastProgress = -1;
    const timer = timeoutMs ? setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch (_error) { /* already gone */ }
    }, timeoutMs) : null;

    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      if (stdout.length > STDERR_TAIL_BYTES) stdout = stdout.slice(-STDERR_TAIL_BYTES);
    });
    child.stderr.on('data', chunk => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > STDERR_TAIL_BYTES) stderr = stderr.slice(-STDERR_TAIL_BYTES);
      if (typeof options.onProgress === 'function') {
        const seconds = parseFFmpegTime(text);
        if (seconds !== null && seconds !== lastProgress) {
          lastProgress = seconds;
          try { options.onProgress(seconds); } catch (_error) { /* progress is best effort */ }
        }
      }
    });
    child.on('error', error => {
      if (timer) clearTimeout(timer);
      error.stderr = stderr;
      reject(error);
    });
    child.on('close', code => {
      if (timer) clearTimeout(timer);
      if (timedOut) {
        const error = new Error(`FFmpeg timed out after ${Math.round(timeoutMs / 1000)}s and was stopped`);
        error.code = 'FFMPEG_TIMEOUT';
        error.stderr = stderr;
        reject(error);
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' | ');
      const error = new Error(`FFmpeg exited with code ${code}${tail ? `: ${tail}` : ''}`);
      error.code = code;
      error.stderr = stderr;
      reject(error);
    });
  });
}

// Generous timeout for a render of `mediaSeconds` of output: FFMPEG_TIMEOUT_MS
// wins, otherwise 3 minutes + 6x real time (a slow laptop encodes 1080p at
// roughly 0.5-2x real time).
function renderTimeoutMs(mediaSeconds) {
  const configured = defaultTimeoutMs();
  if (configured) return configured;
  const seconds = Math.max(0, Number(mediaSeconds) || 0);
  return Math.round((180 + seconds * 6) * 1000);
}

function getFFprobePath() {
  if (process.env.FFPROBE_PATH) return process.env.FFPROBE_PATH;
  const ffmpegPath = getFFmpegPath();
  if (ffmpegPath !== 'ffmpeg') {
    const candidate = ffmpegPath.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');
    if (candidate !== ffmpegPath && fs.existsSync(candidate)) return candidate;
  }
  return 'ffprobe';
}

async function getMediaDuration(filePath) {
  try {
    const { stdout } = await execFileAsync(getFFprobePath(), [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', filePath
    ]);
    const duration = Number(String(stdout || '').trim());
    if (Number.isFinite(duration) && duration > 0) return duration;
  } catch (_error) {
    // The bundled ffmpeg-static package does not include ffprobe; use FFmpeg's metadata output below.
  }

  try {
    await runFFmpeg(['-i', filePath]);
  } catch (error) {
    const match = String(error.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
    if (match) {
      const duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      if (Number.isFinite(duration) && duration > 0) return duration;
    }
  }
  throw new Error(`Could not determine media duration for ${filePath}`);
}

function ffmpegInstallHint() {
  const hints = {
    win32: 'winget install Gyan.FFmpeg (then restart your terminal)',
    darwin: 'brew install ffmpeg',
    linux: 'sudo apt install ffmpeg (or your distro equivalent)'
  };

  const platformHint = hints[process.platform] || 'https://ffmpeg.org/download.html';
  return `FFmpeg not found. Install it with: ${platformHint} — or run "npm install" again to fetch the bundled ffmpeg-static binary, or set FFMPEG_PATH to your ffmpeg executable.`;
}

async function hasAudioStream(filePath) {
  try {
    const { stdout } = await execFileAsync(getFFprobePath(), [
      '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0', filePath
    ]);
    return /audio/.test(String(stdout || ''));
  } catch (_error) {
    // No ffprobe: FFmpeg prints "Stream #0:1: Audio:" for files with audio.
  }
  try {
    await runFFmpeg(['-i', filePath]);
  } catch (error) {
    return /Stream #\d+:\d+.*Audio:/i.test(String(error.stderr || ''));
  }
  return false;
}

module.exports = {
  getFFmpegPath, getFFprobePath, getMediaDuration, checkFFmpeg, runFFmpeg,
  ffmpegInstallHint, renderTimeoutMs, parseFFmpegTime, hasAudioStream
};
