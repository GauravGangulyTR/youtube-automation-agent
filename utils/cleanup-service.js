'use strict';

const fs = require('fs').promises;
const path = require('path');
const { Logger } = require('./logger');

// Removes local media for rejected / failed / placeholder productions and
// orphan files nothing references any more. Published, approved and scheduled
// content is never touched.

const PROJECT_ROOT = path.join(__dirname, '..');
const MEDIA_DIRS = [
  'data/videos', 'data/audio', 'data/captions', 'data/assets', 'data/scripts', 'data/shorts',
  'data/images', 'data/thumbnails', 'uploads/thumbnails'
];
const STOCK_DIR = 'data/stock-cache';
const PROTECTED_SCHEDULE = new Set(['scheduled', 'paused', 'uploading', 'uploaded', 'published', 'reconciliation_required']);
const PROTECTED_REVIEW = new Set(['approved', 'scheduled', 'published']);
const ACTIVE_JOB = new Set(['queued', 'running']);
const DAY_MS = 24 * 3600 * 1000;

function enabledFlag(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  return !/^(0|false|off|no)$/i.test(String(value).trim());
}

function key(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

class CleanupService {
  constructor(db, options = {}) {
    this.db = db;
    this.root = options.root || PROJECT_ROOT;
    this.logger = options.logger || new Logger('Cleanup');
    this.now = options.now || (() => Date.now());
  }

  get retentionDays() {
    const days = Number(process.env.CLEANUP_REJECTED_AFTER_DAYS ?? 3);
    return Number.isFinite(days) && days >= 0 ? days : 3;
  }

  get stockCacheDays() {
    const days = Number(process.env.STOCK_CACHE_MAX_DAYS ?? 30);
    return Number.isFinite(days) && days >= 1 ? days : 30;
  }

  mediaRoots() {
    return MEDIA_DIRS.map(dir => path.join(this.root, dir));
  }

  insideMedia(filePath) {
    const target = key(filePath);
    return [...this.mediaRoots(), path.join(this.root, STOCK_DIR)].some(root => {
      const base = key(root);
      return target === base || target.startsWith(base + path.sep);
    });
  }

  // Collect every string in a row / JSON blob that points at a media file.
  collectPaths(value, out = new Set(), depth = 0) {
    if (value === null || value === undefined || depth > 12) return out;
    if (typeof value === 'string') {
      const text = value.trim();
      if ((text.startsWith('{') || text.startsWith('[')) && text.length < 2_000_000) {
        try { return this.collectPaths(JSON.parse(text), out, depth + 1); } catch (_error) { /* plain string */ }
      }
      if (text.length > 4 && text.length < 1024 && /[\\/]/.test(text) && /\.[a-z0-9]{2,5}$/i.test(text)) {
        const resolved = path.isAbsolute(text) ? text : path.join(this.root, text);
        if (this.insideMedia(resolved)) out.add(key(resolved));
      }
      return out;
    }
    if (Array.isArray(value)) {
      value.forEach(item => this.collectPaths(item, out, depth + 1));
    } else if (typeof value === 'object') {
      Object.values(value).forEach(item => this.collectPaths(item, out, depth + 1));
    }
    return out;
  }

  async tablesWithProductionId() {
    const tables = await this.db.getAllRows("SELECT name FROM sqlite_master WHERE type = 'table'");
    const result = [];
    for (const { name } of tables) {
      if (!/^[A-Za-z0-9_]+$/.test(name)) continue;
      const columns = await this.db.getAllRows(`PRAGMA table_info(${name})`);
      if (columns.some(column => column.name === 'production_id')) result.push(name);
    }
    return result;
  }

  async listFiles(dir) {
    const files = [];
    const walk = async current => {
      let entries;
      try { entries = await fs.readdir(current, { withFileTypes: true }); } catch (_error) { return; }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.isFile()) {
          const stat = await fs.stat(full).catch(() => null);
          if (stat) files.push({ path: full, bytes: stat.size, mtimeMs: stat.mtimeMs });
        }
      }
    };
    await walk(dir);
    return files;
  }

  // Map every production to its status and the files it references.
  async inventory() {
    const productions = await this.db.getAllRows(
      `SELECT p.id, p.status, p.assets, p.timeline, p.created_at, cr.status AS review_status, cr.reviewed_at
       FROM productions p LEFT JOIN content_reviews cr ON cr.production_id = p.id`
    );
    const map = new Map(productions.map(row => [row.id, {
      id: row.id,
      createdAt: row.created_at,
      reviewStatus: row.review_status || (row.status === 'rejected' ? 'rejected' : null),
      reviewedAt: row.reviewed_at || null,
      scheduleStatuses: new Set(),
      jobStatuses: new Set(),
      simulated: false,
      files: this.collectPaths([row.assets, row.timeline])
    }]));
    try {
      const assets = productions.map(row => JSON.parse(row.assets || '{}'));
      productions.forEach((row, index) => { map.get(row.id).simulated = assets[index]?.finalVideo?.simulated === true || !assets[index]?.finalVideo?.path; });
    } catch (_error) { /* malformed assets: treat as not simulated */ }

    for (const table of await this.tablesWithProductionId()) {
      if (table === 'content_reviews') continue;
      const rows = await this.db.getAllRows(`SELECT * FROM ${table}`).catch(() => []);
      for (const row of rows) {
        const entry = map.get(row.production_id);
        if (!entry) continue;
        if (table === 'publish_schedule' && row.status) entry.scheduleStatuses.add(row.status);
        if (table === 'generation_jobs' && row.status) entry.jobStatuses.add(row.status);
        this.collectPaths(row, entry.files);
      }
    }
    // Jobs that never produced a production row still own nothing on disk we can map,
    // but an active job means media may be mid-write: orphan sweep must wait.
    const active = await this.db.getAllRows("SELECT id FROM generation_jobs WHERE status IN ('queued','running')").catch(() => []);
    return { productions: map, activeJobs: active.length };
  }

  isProtected(entry) {
    if (PROTECTED_REVIEW.has(entry.reviewStatus)) return true;
    if ([...entry.scheduleStatuses].some(status => PROTECTED_SCHEDULE.has(status))) return true;
    if ([...entry.jobStatuses].some(status => ACTIVE_JOB.has(status))) return true;
    return false;
  }

  purgeReason(entry, cutoffMs) {
    if (this.isProtected(entry)) return null;
    const stamp = Date.parse(String(entry.reviewedAt || entry.createdAt || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(entry.reviewedAt || entry.createdAt || '')) ? '' : 'Z'));
    if (Number.isFinite(stamp) && stamp > cutoffMs) return null;
    if (entry.reviewStatus === 'rejected') return 'rejected';
    if (entry.jobStatuses.has('failed') && !entry.jobStatuses.has('completed')) return 'failed';
    if (entry.simulated) return 'placeholder';
    return null;
  }

  /**
   * Plan (dryRun) or perform a cleanup. Returns the files and bytes involved.
   */
  async run({ dryRun = true } = {}) {
    const now = this.now();
    const cutoffMs = now - this.retentionDays * DAY_MS;
    const { productions, activeJobs } = await this.inventory();
    const keep = new Set();
    const purgeProductions = [];
    const purgeFiles = new Map();

    for (const entry of productions.values()) {
      const reason = this.purgeReason(entry, cutoffMs);
      if (reason) {
        purgeProductions.push({ id: entry.id, reason });
        entry.files.forEach(file => { if (!purgeFiles.has(file)) purgeFiles.set(file, `${reason} content ${entry.id}`); });
      } else {
        entry.files.forEach(file => keep.add(file));
      }
    }
    const keptIds = [...productions.values()].filter(entry => !purgeProductions.some(item => item.id === entry.id)).map(entry => entry.id);
    const purgeIds = purgeProductions.map(item => item.id);

    const candidates = [];
    for (const root of this.mediaRoots()) {
      for (const file of await this.listFiles(root)) {
        const fileKey = key(file.path);
        if (keep.has(fileKey)) continue;
        const name = path.basename(file.path);
        if (keptIds.some(id => name.includes(id))) continue;
        const ownedBy = purgeIds.find(id => name.includes(id));
        if (purgeFiles.has(fileKey) || ownedBy) {
          candidates.push({ ...file, reason: purgeFiles.get(fileKey) || `content ${ownedBy}` });
        } else if (!activeJobs && now - file.mtimeMs > Math.max(1, this.retentionDays) * DAY_MS) {
          candidates.push({ ...file, reason: 'orphan (no content uses it)' });
        }
      }
    }
    for (const file of await this.listFiles(path.join(this.root, STOCK_DIR))) {
      const fileKey = key(file.path);
      if (keep.has(fileKey)) continue;
      if (purgeFiles.has(fileKey) || now - file.mtimeMs > this.stockCacheDays * DAY_MS) {
        candidates.push({ ...file, reason: purgeFiles.get(fileKey) || 'old stock cache' });
      }
    }

    const totalBytes = candidates.reduce((sum, file) => sum + file.bytes, 0);
    let deleted = 0;
    if (!dryRun) {
      for (const file of candidates) {
        try {
          await fs.unlink(file.path);
          deleted++;
        } catch (error) {
          if (error.code !== 'ENOENT') this.logger.warn(`Could not delete ${file.path}: ${error.message}`);
        }
      }
      if (candidates.length) this.logger.info(`Cleanup freed ${(totalBytes / 1048576).toFixed(1)} MB (${deleted} files)`);
    }
    return {
      dryRun,
      retentionDays: this.retentionDays,
      files: candidates.map(file => ({ path: path.relative(this.root, file.path), bytes: file.bytes, reason: file.reason })),
      fileCount: candidates.length,
      deleted,
      totalBytes,
      totalMB: Math.round((totalBytes / 1048576) * 10) / 10,
      productions: purgeProductions,
      skippedOrphans: activeJobs > 0
    };
  }

  /** Delete one production and all of its local files. Refuses live content. */
  async deleteContent(productionId, { force = false } = {}) {
    const { productions } = await this.inventory();
    const entry = productions.get(productionId);
    if (!entry) {
      const error = new Error('Content not found');
      error.status = 404;
      throw error;
    }
    if (this.isProtected(entry) && !force) {
      const error = new Error('This video is approved, scheduled, published or still generating. Delete its schedule or wait for the job first.');
      error.status = 409;
      throw error;
    }
    const shared = new Set();
    for (const other of productions.values()) {
      if (other.id !== productionId) other.files.forEach(file => shared.add(file));
    }
    const files = [...entry.files].filter(file => !shared.has(file));
    for (const root of this.mediaRoots()) {
      for (const file of await this.listFiles(root)) {
        if (path.basename(file.path).includes(productionId)) files.push(key(file.path));
      }
    }
    let bytes = 0;
    let deleted = 0;
    for (const file of new Set(files)) {
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      await fs.unlink(file).then(() => { deleted++; bytes += stat.size; }).catch(error => this.logger.warn(`Could not delete ${file}: ${error.message}`));
    }
    for (const dir of [path.join(this.root, 'data', 'shorts', productionId), path.join(this.root, 'data', 'audio', 'scenes', productionId)]) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    for (const table of await this.tablesWithProductionId()) {
      if (table === 'generation_jobs') continue;
      await this.db.executeQuery(`DELETE FROM ${table} WHERE production_id = ?`, [productionId]).catch(() => {});
    }
    await this.db.executeQuery('UPDATE generation_jobs SET production_id = NULL WHERE production_id = ?', [productionId]).catch(() => {});
    await this.db.executeQuery('DELETE FROM productions WHERE id = ?', [productionId]);
    this.logger.info(`Deleted content ${productionId} (${deleted} files, ${(bytes / 1048576).toFixed(1)} MB)`);
    return { productionId, deletedFiles: deleted, freedBytes: bytes, freedMB: Math.round((bytes / 1048576) * 10) / 10 };
  }
}

module.exports = { CleanupService, enabledFlag };
