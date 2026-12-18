import fs from 'node:fs';
import path from 'node:path';
import {
  DATA_DIR,
  CACHE_DIR,
  USERS_DIR,
  SESSION_FILE,
  WIKI_CACHE_VERSION,
} from './config.js';

function ensureDir(dir, mode = 0o700) {
  fs.mkdirSync(dir, { recursive: true, mode });
  try {
    fs.chmodSync(dir, mode);
  } catch {
    /* 某些文件系统不支持 chmod，忽略即可 */
  }
}

export function ensureDataDirs() {
  ensureDir(DATA_DIR, 0o700);
  ensureDir(CACHE_DIR, 0o700);
  ensureDir(USERS_DIR, 0o700);
}

export function readJson(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) return fallback;
    return JSON.parse(text);
  } catch (error) {
    console.warn(`[store] 读取 ${path.basename(file)} 失败：${error.message}`);
    return fallback;
  }
}

export function writeJsonAtomic(file, data, mode = 0o600) {
  const dir = path.dirname(file);
  ensureDir(dir, 0o700);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const text = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, mode);
  } catch {
    /* ignore */
  }
}

export function validateUid(uid) {
  const value = String(uid ?? '');
  if (!/^\d{1,20}$/.test(value)) {
    throw new Error('无效的用户 ID');
  }
  return value;
}

function userDir(uid) {
  return path.join(USERS_DIR, validateUid(uid));
}

/* ------------------------------- 登录会话 ------------------------------- */

const EMPTY_SESSION = { version: 1, cookie: null, user: null, savedAt: null };

export function getSession() {
  ensureDataDirs();
  const session = readJson(SESSION_FILE, EMPTY_SESSION);
  if (!session || typeof session !== 'object') return { ...EMPTY_SESSION };
  return {
    version: 1,
    cookie: session.cookie && typeof session.cookie === 'object' ? session.cookie : null,
    user: session.user && session.user.uid ? session.user : null,
    savedAt: session.savedAt || null,
  };
}

export function saveSession({ cookie, user }) {
  ensureDataDirs();
  const session = {
    version: 1,
    cookie,
    user: {
      uid: validateUid(user.uid),
      nickname: user.nickname || '网易云用户',
      avatarUrl: user.avatarUrl || '',
      backgroundUrl: user.backgroundUrl || '',
    },
    savedAt: new Date().toISOString(),
  };
  writeJsonAtomic(SESSION_FILE, session, 0o600);
  return session;
}

export function clearSession() {
  try {
    if (fs.existsSync(SESSION_FILE)) fs.unlinkSync(SESSION_FILE);
  } catch (error) {
    console.warn('[store] 清除登录会话失败：', error.message);
  }
}

/* ------------------------------- 用户状态 ------------------------------- */

const EMPTY_STATE = () => ({
  version: 1,
  managed: {},
  synced: {},
  lastAppliedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: null,
});

export function getUserState(uid) {
  const file = path.join(userDir(uid), 'state.json');
  const state = readJson(file, null);
  if (!state || typeof state !== 'object') return EMPTY_STATE();
  return {
    ...EMPTY_STATE(),
    ...state,
    managed: state.managed && typeof state.managed === 'object' ? state.managed : {},
    synced: state.synced && typeof state.synced === 'object' ? state.synced : {},
  };
}

export function saveUserState(uid, state) {
  const file = path.join(userDir(uid), 'state.json');
  const next = { ...state, version: 1, updatedAt: new Date().toISOString() };
  writeJsonAtomic(file, next, 0o600);
  return next;
}

export function getAnalysis(uid) {
  const file = path.join(userDir(uid), 'analysis.json');
  const analysis = readJson(file, null);
  if (!analysis || typeof analysis !== 'object' || !Array.isArray(analysis.tracks)) return null;
  return analysis;
}

export function saveAnalysis(uid, analysis) {
  const file = path.join(userDir(uid), 'analysis.json');
  writeJsonAtomic(file, { ...analysis, version: 1 }, 0o600);
}

/* ------------------------------ 歌曲百科缓存 ------------------------------ */

const WIKI_CACHE_FILE = path.join(CACHE_DIR, 'wiki.json');
let wikiCache = null;
let wikiDirty = false;
let wikiFlushTimer = null;

function loadWikiCache() {
  if (wikiCache) return wikiCache;
  ensureDataDirs();
  const raw = readJson(WIKI_CACHE_FILE, {});
  wikiCache = raw && typeof raw === 'object' && raw.items && typeof raw.items === 'object'
    ? raw.items
    : {};
  return wikiCache;
}

export function getCachedWiki(songId) {
  const cache = loadWikiCache();
  const entry = cache[String(songId)];
  if (!entry || entry.v !== WIKI_CACHE_VERSION || !Array.isArray(entry.genres)) return null;
  return {
    genres: Array.isArray(entry.genres) ? entry.genres : [],
    tags: Array.isArray(entry.tags) ? entry.tags : [],
    at: entry.at || null,
  };
}

export function flushWikiCache() {
  if (!wikiDirty || !wikiCache) return;
  if (wikiFlushTimer) {
    clearTimeout(wikiFlushTimer);
    wikiFlushTimer = null;
  }
  try {
    ensureDataDirs();
    writeJsonAtomic(WIKI_CACHE_FILE, { version: WIKI_CACHE_VERSION, items: wikiCache }, 0o600);
    wikiDirty = false;
  } catch (error) {
    console.warn('[store] 写入歌曲缓存失败：', error.message);
  }
}

function scheduleWikiFlush() {
  if (wikiFlushTimer) return;
  wikiFlushTimer = setTimeout(() => {
    wikiFlushTimer = null;
    flushWikiCache();
  }, 1500);
  if (typeof wikiFlushTimer.unref === 'function') wikiFlushTimer.unref();
}

export function setCachedWiki(songId, meta) {
  const cache = loadWikiCache();
  cache[String(songId)] = {
    v: WIKI_CACHE_VERSION,
    genres: Array.isArray(meta.genres) ? meta.genres : [],
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    at: new Date().toISOString(),
  };
  wikiDirty = true;
  scheduleWikiFlush();
}

export function getWikiCacheStats() {
  const cache = loadWikiCache();
  return { count: Object.keys(cache).length, file: WIKI_CACHE_FILE };
}

export function resetWikiCacheForTests() {
  wikiCache = null;
  wikiDirty = false;
  if (wikiFlushTimer) clearTimeout(wikiFlushTimer);
  wikiFlushTimer = null;
}

process.on('exit', () => {
  try {
    flushWikiCache();
  } catch {
    /* ignore */
  }
});

export default {
  ensureDataDirs,
  readJson,
  writeJsonAtomic,
  getSession,
  saveSession,
  clearSession,
  getUserState,
  saveUserState,
  getAnalysis,
  saveAnalysis,
  getCachedWiki,
  setCachedWiki,
  flushWikiCache,
};