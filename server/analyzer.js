import crypto from 'node:crypto';
import {
  DEFAULT_SCHEME,
  JOB_TTL_MS,
  NETEASE_LIBRARY_URL,
  PLAYLIST_PREFIX,
  WIKI_CONCURRENCY,
  playlistUrl,
} from './config.js';
import {
  SCHEME_DEFINITIONS,
  SCHEME_IDS,
  categoryLabel,
  classifyLibrary,
  classifyTrack,
  getSchemeDefinition,
  getSchemesPayload,
} from './classifier.js';
import {
  clearSession,
  flushWikiCache,
  getAnalysis,
  getCachedWiki,
  getUserState,
  saveAnalysis,
  setCachedWiki,
} from './store.js';
import {
  isAuthError,
  getLikedLibrary,
  getWikiMeta,
} from './netease.js';
import {
  createEmptyDemoState,
  demoRuntime,
  loadDemoTracks,
  resetDemoRuntime,
} from './demo.js';
import { mapLimit, normalizeCover, sleep } from './util.js';

const jobs = new Map();
const activeJobs = new Map();
const DEMO_SOURCE_NICKNAME = '演示听众';

function createJob({ uid, demo = false, scheme = DEFAULT_SCHEME }) {
  const job = {
    id: crypto.randomUUID(),
    uid,
    demo,
    scheme,
    status: 'running',
    stage: 'library',
    total: 0,
    processed: 0,
    cached: 0,
    failed: 0,
    recent: [],
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
    message: '',
  };
  jobs.set(job.id, job);
  return job;
}

function activeKey({ uid, demo }) {
  return demo ? 'demo' : `uid:${uid}`;
}

function pruneJobs() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status === 'running') continue;
    if (now - (job.finishedAt || job.startedAt) > JOB_TTL_MS) {
      jobs.delete(id);
    }
  }
}

export function getJob(jobId) {
  pruneJobs();
  return jobs.get(jobId) || null;
}

export function publicJob(job) {
  return {
    id: job.id,
    demo: job.demo,
    status: job.status,
    stage: job.stage,
    total: job.total,
    processed: job.processed,
    cached: job.cached,
    failed: job.failed,
    recent: job.recent,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    elapsedMs: (job.finishedAt || Date.now()) - job.startedAt,
    error: job.error,
    message: job.message,
  };
}

function cleanOverridesForTracks(previousOverrides, tracks) {
  const output = {};
  for (const scheme of SCHEME_IDS) {
    const def = getSchemeDefinition(scheme);
    const validKeys = new Set(def.categories.map((category) => category.key));
    const raw = previousOverrides?.[scheme] || {};
    const cleaned = {};
    for (const track of tracks) {
      const id = String(track.id);
      const key = raw[id];
      if (!key || !validKeys.has(key)) continue;
      const auto = classifyTrack(track, scheme).categoryKey;
      if (key !== auto) cleaned[id] = key;
    }
    output[scheme] = cleaned;
  }
  return output;
}

function normaliseLoadedAnalysis(analysis) {
  if (!analysis) return null;
  const tracks = (analysis.tracks || []).map((track) => ({
    ...track,
    id: String(track.id),
    genres: Array.isArray(track.genres) ? track.genres : [],
    tags: Array.isArray(track.tags) ? track.tags : [],
  }));
  return {
    ...analysis,
    tracks,
    scheme: SCHEME_IDS.includes(analysis.scheme) ? analysis.scheme : DEFAULT_SCHEME,
    overrides: cleanOverridesForTracks(analysis.overrides, tracks),
  };
}

function buildManagedPlaylists(scheme, state, tracks) {
  const def = getSchemeDefinition(scheme);
  const categoryMap = new Map(def.categories.map((category) => [category.key, category]));
  const archivedByCategory = new Map();
  for (const track of tracks) {
    if (track.archived) {
      archivedByCategory.set(track.categoryKey, (archivedByCategory.get(track.categoryKey) || 0) + 1);
    }
  }
  const order = new Map(def.categories.map((category, index) => [category.key, index]));
  const list = [];
  for (const [stateKey, entry] of Object.entries(state.managed || {})) {
    if (!stateKey.startsWith(`${scheme}:`)) continue;
    const key = stateKey.slice(scheme.length + 1);
    if (!entry?.playlistId) continue;
    const category = categoryMap.get(key);
    list.push({
      key,
      stateKey,
      label: category?.label || entry.name || key,
      color: category?.color || '#8A8177',
      playlistId: String(entry.playlistId),
      name: entry.name || `${PLAYLIST_PREFIX}${category?.label || key}`,
      url: playlistUrl(entry.playlistId),
      archivedCount: archivedByCategory.get(key) || 0,
      createdAt: entry.createdAt || null,
    });
  }
  list.sort((a, b) => (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999));
  return list;
}

/**
 * 把持久化分析 + 用户归档状态组合成前端需要的载荷。
 */
export function buildAnalysisPayload(analysis, state, { demo = false } = {}) {
  const safeAnalysis = normaliseLoadedAnalysis(analysis);
  if (!safeAnalysis) return null;
  const safeState = state || { managed: {}, synced: {}, lastAppliedAt: null };
  const scheme = safeAnalysis.scheme;
  const def = getSchemeDefinition(scheme);
  const overrides = safeAnalysis.overrides?.[scheme] || {};
  const { tracks, groups } = classifyLibrary(safeAnalysis.tracks, scheme, overrides);

  const syncedSets = new Map();
  for (const [stateKey, ids] of Object.entries(safeState.synced || {})) {
    syncedSets.set(stateKey, new Set((ids || []).map(String)));
  }

  const groupArchived = new Map();
  let archivedCount = 0;
  for (const track of tracks) {
    const stateKey = `${scheme}:${track.categoryKey}`;
    const managed = safeState.managed?.[stateKey];
    const archived = Boolean(managed?.playlistId && syncedSets.get(stateKey)?.has(track.id));
    track.archived = archived;
    if (archived) {
      archivedCount += 1;
      groupArchived.set(track.categoryKey, (groupArchived.get(track.categoryKey) || 0) + 1);
    }
  }
  for (const group of groups) {
    group.archivedCount = groupArchived.get(group.key) || 0;
  }

  const managedPlaylists = buildManagedPlaylists(scheme, safeState, tracks);
  const uncategorized = tracks.filter((track) => track.categoryKey === 'uncategorized').length;
  const wikiFailed =
    safeAnalysis.scanStats?.wikiFailed ??
    tracks.filter((track) => !track.genres.length && !track.tags.length).length;

  return {
    analysisId: safeAnalysis.createdAt,
    createdAt: safeAnalysis.createdAt,
    scheme,
    schemes: getSchemesPayload(),
    categories: def.categories,
    tracks,
    groups,
    source: safeAnalysis.source,
    stats: {
      total: tracks.length,
      categorized: tracks.length - uncategorized,
      uncategorized,
      archivedCount,
      wikiFailed,
      categoryCount: groups.filter((group) => group.key !== 'uncategorized').length,
      managedPlaylistCount: managedPlaylists.length,
      overrideCount: Object.keys(overrides).length,
      missingSongs: safeAnalysis.scanStats?.missingSongs || 0,
    },
    scanStats: safeAnalysis.scanStats || null,
    managedPlaylists,
    lastAppliedAt: safeState.lastAppliedAt || null,
    archiveUrl: NETEASE_LIBRARY_URL,
    playlistPrefix: PLAYLIST_PREFIX,
    demo: Boolean(demo || safeAnalysis.demo),
  };
}

export function getLatestAnalysis(uid) {
  const analysis = getAnalysis(uid);
  if (!analysis) return null;
  return buildAnalysisPayload(analysis, getUserState(uid));
}

export function getDemoLatest() {
  if (!demoRuntime.analysis) return null;
  return buildAnalysisPayload(demoRuntime.analysis, demoRuntime.state, { demo: true });
}

function ensureScheme(scheme) {
  if (!SCHEME_IDS.includes(scheme)) {
    const error = new Error('不支持的分类方式');
    error.code = 'BAD_REQUEST';
    error.status = 400;
    throw error;
  }
  return scheme;
}

export function switchScheme({ uid, scheme }) {
  ensureScheme(scheme);
  const analysis = getAnalysis(uid);
  if (!analysis) {
    const error = new Error('还没有可用的分析结果，请先扫描红心');
    error.code = 'NO_ANALYSIS';
    error.status = 404;
    throw error;
  }
  const next = { ...analysis, scheme, updatedAt: new Date().toISOString() };
  saveAnalysis(uid, next);
  return buildAnalysisPayload(next, getUserState(uid));
}

export function switchDemoScheme(scheme) {
  ensureScheme(scheme);
  if (!demoRuntime.analysis) {
    const error = new Error('演示尚未开始');
    error.code = 'NO_ANALYSIS';
    error.status = 404;
    throw error;
  }
  demoRuntime.analysis = {
    ...demoRuntime.analysis,
    scheme,
    updatedAt: new Date().toISOString(),
  };
  return buildAnalysisPayload(demoRuntime.analysis, demoRuntime.state, { demo: true });
}

function applyMove(analysis, { trackId, categoryKey, reset = false }) {
  const scheme = analysis.scheme;
  const track = analysis.tracks.find((item) => String(item.id) === String(trackId));
  if (!track) {
    const error = new Error('没有找到这首歌');
    error.code = 'BAD_REQUEST';
    error.status = 400;
    throw error;
  }
  const def = getSchemeDefinition(scheme);
  const validKeys = new Set(def.categories.map((category) => category.key));
  const autoKey = classifyTrack(track, scheme).categoryKey;
  const overrides = { ...(analysis.overrides?.[scheme] || {}) };
  const targetKey = reset ? autoKey : categoryKey;
  if (!targetKey || !validKeys.has(targetKey)) {
    const error = new Error('目标分类不存在');
    error.code = 'BAD_REQUEST';
    error.status = 400;
    throw error;
  }
  if (reset || targetKey === autoKey) delete overrides[String(trackId)];
  else overrides[String(trackId)] = targetKey;

  const nextAnalysis = {
    ...analysis,
    overrides: { ...(analysis.overrides || {}), [scheme]: overrides },
    updatedAt: new Date().toISOString(),
  };
  return { analysis: nextAnalysis };
}

export function moveTrack({ uid, trackId, categoryKey, reset = false }) {
  const analysis = getAnalysis(uid);
  if (!analysis) {
    const error = new Error('还没有可用的分析结果，请先扫描红心');
    error.code = 'NO_ANALYSIS';
    error.status = 404;
    throw error;
  }
  const { analysis: nextAnalysis } = applyMove(analysis, { trackId, categoryKey, reset });
  saveAnalysis(uid, nextAnalysis);
  return buildAnalysisPayload(nextAnalysis, getUserState(uid));
}

export function moveDemoTrack({ trackId, categoryKey, reset = false }) {
  if (!demoRuntime.analysis) {
    const error = new Error('演示尚未开始');
    error.code = 'NO_ANALYSIS';
    error.status = 404;
    throw error;
  }
  const { analysis: nextAnalysis } = applyMove(demoRuntime.analysis, {
    trackId,
    categoryKey,
    reset,
  });
  demoRuntime.analysis = nextAnalysis;
  return buildAnalysisPayload(nextAnalysis, demoRuntime.state, { demo: true });
}

/* ------------------------------- 扫描任务 ------------------------------- */

async function fetchWikiWithRetry(track) {
  const cached = getCachedWiki(track.id);
  if (cached) return { meta: { ...cached, ok: true }, cached: true };

  let lastError = null;
  let emptyAttempts = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const meta = await getWikiMeta(track.id);
      if (meta.ok) {
        // 缓存成功读取到的百科标签；下次扫描直接命中，不再请求网易云。
        setCachedWiki(track.id, meta);
        return { meta, cached: false };
      }
      emptyAttempts += 1;
      if (emptyAttempts >= 2) return { meta: { ok: false, genres: [], tags: [] }, cached: false };
      await sleep(250);
    } catch (error) {
      if (isAuthError(error)) throw error;
      lastError = error;
      if (attempt < 2) await sleep(450 * (attempt + 1));
    }
  }
  if (lastError) throw lastError;
  return { meta: { ok: false, genres: [], tags: [] }, cached: false };
}

function createRecent(track, meta) {
  return {
    id: track.id,
    name: track.name,
    artist: track.artist,
    cover: normalizeCover(track.cover, 96),
    genres: meta.genres || [],
    tags: meta.tags || [],
  };
}

async function runRealJob(job, { uid, cookie }) {
  const key = activeKey({ uid, demo: false });
  try {
    const previous = normaliseLoadedAnalysis(getAnalysis(uid));
    job.stage = 'library';
    job.message = '正在读取「我喜欢的音乐」…';

    const library = await getLikedLibrary(uid, cookie);
    job.total = library.tracks.length;
    job.missingSongs = library.missingCount;
    job.source = library.source;
    if (library.tracks.length === 0) {
      job.stage = 'finalize';
    } else {
      job.stage = 'wiki';
      job.message = '正在解读每首歌的曲风与心情…';

      const enriched = await mapLimit(
        library.tracks,
        WIKI_CONCURRENCY,
        async (track) => {
          let meta;
          let cached = false;
          try {
            const result = await fetchWikiWithRetry(track);
            meta = result.meta;
            cached = result.cached;
          } catch (error) {
            if (isAuthError(error)) throw error;
            meta = { ok: false, genres: [], tags: [] };
          }
          if (cached) job.cached += 1;
          if (!meta.ok) job.failed += 1;

          job.processed += 1;
          job.recent.unshift(createRecent(track, meta));
          if (job.recent.length > 5) job.recent.length = 5;

          return {
            ...track,
            genres: meta.genres || [],
            tags: meta.tags || [],
            wikiOk: Boolean(meta.ok),
          };
        },
      );

      job.stage = 'finalize';
      job.message = '正在把歌曲放进合适的歌单…';

      const tracks = library.tracks.map((track, index) => enriched[index]);
      const overrides = cleanOverridesForTracks(previous?.overrides, tracks);
      const analysis = {
        version: 1,
        demo: false,
        scheme: previous?.scheme || job.scheme || DEFAULT_SCHEME,
        createdAt: new Date().toISOString(),
        source: library.source,
        tracks,
        overrides,
        scanStats: {
          total: tracks.length,
          wikiFailed: job.failed,
          wikiCached: job.cached,
          missingSongs: library.missingCount,
          elapsedMs: Date.now() - job.startedAt,
          fetchedAt: new Date().toISOString(),
        },
      };
      saveAnalysis(uid, analysis);
      job.finishedAt = Date.now();
      job.status = 'done';
      job.stage = 'done';
      job.message = '整理完成';
    }

    if (library.tracks.length === 0) {
      const analysis = {
        version: 1,
        demo: false,
        scheme: previous?.scheme || job.scheme || DEFAULT_SCHEME,
        createdAt: new Date().toISOString(),
        source: library.source,
        tracks: [],
        overrides: {},
        scanStats: {
          total: 0,
          wikiFailed: 0,
          wikiCached: 0,
          missingSongs: library.missingCount,
          elapsedMs: Date.now() - job.startedAt,
          fetchedAt: new Date().toISOString(),
        },
      };
      saveAnalysis(uid, analysis);
      job.finishedAt = Date.now();
      job.status = 'done';
      job.stage = 'done';
      job.message = '红心歌单里还没有歌曲';
    }
  } catch (error) {
    job.status = 'error';
    job.stage = 'error';
    job.finishedAt = Date.now();
    job.error = {
      code: error?.code || 'ANALYSIS_FAILED',
      message: error?.message || '扫描红心失败，请稍后重试',
    };
    if (isAuthError(error)) {
      clearSession();
      job.error = { code: 'AUTH_EXPIRED', message: '登录已失效，请重新扫码登录' };
    }
  } finally {
    if (jobs.get(job.id)?.status !== 'running') activeJobs.delete(key);
    flushWikiCache();
  }
}

export function startAnalysis({ uid, cookie, demo = false, fast = false }) {
  pruneJobs();
  const key = activeKey({ uid, demo });
  const activeId = activeJobs.get(key);
  if (activeId) {
    const active = jobs.get(activeId);
    if (active && active.status === 'running') return active;
  }
  if (demo) return startDemoJob({ fast });

  const previous = normaliseLoadedAnalysis(getAnalysis(uid));
  const job = createJob({
    uid,
    demo: false,
    scheme: previous?.scheme || DEFAULT_SCHEME,
  });
  activeJobs.set(key, job.id);
  // 不 await：任务在后台运行，前端轮询进度。
  runRealJob(job, { uid, cookie });
  return job;
}

function startDemoJob({ fast = false } = {}) {
  const key = 'demo';
  resetDemoRuntime();
  const tracks = loadDemoTracks();
  const job = createJob({
    uid: 'demo',
    demo: true,
    scheme: DEFAULT_SCHEME,
  });
  activeJobs.set(key, job.id);
  job.total = tracks.length;
  job.stage = 'library';
  job.message = '正在打开演示歌单…';

  (async () => {
    try {
      const wait = Math.max(0, fast ? 0 : 420);
      if (wait) await sleep(wait);
      job.stage = 'wiki';
      job.message = '正在解读每首歌的曲风与心情…';
      for (const track of tracks) {
        if (!fast) await sleep(15);
        const meta = { ok: true, genres: track.genres || [], tags: track.tags || [] };
        job.processed += 1;
        job.recent.unshift(createRecent(track, meta));
        if (job.recent.length > 5) job.recent.length = 5;
      }
      job.stage = 'finalize';
      job.message = '正在把歌曲放进合适的歌单…';
      if (!fast) await sleep(220);
      const analysis = {
        version: 1,
        demo: true,
        scheme: DEFAULT_SCHEME,
        createdAt: new Date().toISOString(),
        source: {
          uid: 'demo',
          nickname: DEMO_SOURCE_NICKNAME,
          playlistId: 'demo',
          playlistName: '我喜欢的音乐',
          cover: tracks[0]?.cover || '',
          trackCount: tracks.length,
          playlistTrackCount: tracks.length,
          fetchedAt: new Date().toISOString(),
        },
        tracks,
        overrides: { genre: {}, mood: {} },
        scanStats: {
          total: tracks.length,
          wikiFailed: 0,
          wikiCached: 0,
          missingSongs: 0,
          elapsedMs: Date.now() - job.startedAt,
          fetchedAt: new Date().toISOString(),
        },
      };
      demoRuntime.analysis = analysis;
      demoRuntime.state = createEmptyDemoState();
      job.finishedAt = Date.now();
      job.status = 'done';
      job.stage = 'done';
      job.message = '演示整理完成';
    } catch (error) {
      job.status = 'error';
      job.stage = 'error';
      job.finishedAt = Date.now();
      job.error = { code: error?.code || 'DEMO_FAILED', message: error?.message || '演示加载失败' };
    } finally {
      activeJobs.delete(key);
    }
  })();

  return job;
}

export function getStateFor({ uid, demo = false }) {
  return demo ? demoRuntime.state : getUserState(uid);
}

export default {
  startAnalysis,
  getJob,
  publicJob,
  getLatestAnalysis,
  getDemoLatest,
  buildAnalysisPayload,
  switchScheme,
  switchDemoScheme,
  moveTrack,
  moveDemoTrack,
  getStateFor,
};
