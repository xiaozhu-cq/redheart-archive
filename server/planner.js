import crypto from 'node:crypto';
import {
  PLAN_TTL_MS,
  PLAYBACK_ADD_CHUNK,
  RATE_LIMIT_RETRY_DELAYS,
  PLAYLIST_PREFIX,
  WRITE_GAP_MS,
  playlistUrl,
} from './config.js';
import {
  categoryLabel,
  getSchemeDefinition,
  SCHEME_IDS,
} from './classifier.js';
import {
  getUserState,
  saveUserState,
} from './store.js';
import {
  addTracksToPlaylist,
  createPlaylist,
  fetchPlaylistTrackIdMap,
  getCreatedPlaylists,
  isAuthError,
  isRateLimitError,
  removeTracksFromPlaylist,
} from './netease.js';
import {
  getDemoLatest,
  getLatestAnalysis,
} from './analyzer.js';
import { demoRuntime } from './demo.js';
import { normalizeCover, sleep } from './util.js';

const plans = new Map();
const contextCache = new Map();
const CONTEXT_TTL_MS = 15 * 1000;

export class PlannerError extends Error {
  constructor(message, code = 'PLAN_FAILED', status = 400) {
    super(message);
    this.name = 'PlannerError';
    this.code = code;
    this.status = status;
  }
}

function prunePlans() {
  const now = Date.now();
  for (const [id, plan] of plans) {
    if (plan.applying) continue;
    if (plan.expiresAt <= now) plans.delete(id);
  }
}

export function invalidatePlanContext(uid) {
  if (!uid) {
    contextCache.clear();
    return;
  }
  for (const key of [...contextCache.keys()]) {
    if (key.startsWith(`${uid}:`)) contextCache.delete(key);
  }
}

/* --------------------------- 上下文（真实 / 演示） --------------------------- */

async function getRealContext(uid, cookie, scheme) {
  const cacheKey = `${uid}:${scheme}`;
  const cached = contextCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const state = getUserState(uid);
  const playlists = await getCreatedPlaylists(uid, cookie);
  const existingIds = new Set(playlists.map((playlist) => playlist.id));
  const reservedIds = new Set(
    Object.values(state.managed || {})
      .map((entry) => String(entry?.playlistId || ''))
      .filter(Boolean),
  );
  const managedIds = new Set(
    Object.entries(state.managed || {})
      .filter(([stateKey]) => stateKey.startsWith(`${scheme}:`))
      .map(([, entry]) => String(entry?.playlistId || ''))
      .filter(Boolean),
  );

  const fetchIds = new Set();
  for (const id of managedIds) {
    if (existingIds.has(id)) fetchIds.add(id);
  }
  for (const playlist of playlists) {
    if (playlist.name.startsWith(PLAYLIST_PREFIX) && !reservedIds.has(playlist.id)) {
      fetchIds.add(playlist.id);
    }
  }

  const currentTracks = await fetchPlaylistTrackIdMap([...fetchIds], cookie);
  const context = {
    playlists,
    currentTracks,
    expiresAt: Date.now() + CONTEXT_TTL_MS,
  };
  contextCache.set(cacheKey, context);
  return context;
}

function buildDemoContext(scheme) {
  const state = demoRuntime.state;
  const playlists = [];
  const currentTracks = new Map();
  for (const [stateKey, entry] of Object.entries(state.managed || {})) {
    if (!stateKey.startsWith(`${scheme}:`)) continue;
    const playlistId = String(entry?.playlistId || '');
    if (!playlistId) continue;
    playlists.push({
      id: playlistId,
      name: entry.name || '',
      creatorId: 'demo',
      specialType: 0,
    });
    const existing = state.playlistTracks?.[playlistId];
    const fallback = state.synced?.[stateKey];
    currentTracks.set(
      playlistId,
      new Set((Array.isArray(existing) ? existing : Array.isArray(fallback) ? fallback : []).map(String)),
    );
  }
  return { playlists, currentTracks };
}

/* ------------------------------- 纯规划逻辑 ------------------------------- */

function categoryGroupOrder(tracks, scheme) {
  const def = getSchemeDefinition(scheme);
  const counts = new Map();
  for (const track of tracks) {
    counts.set(track.categoryKey, (counts.get(track.categoryKey) || 0) + 1);
  }
  const order = new Map(def.categories.map((category, index) => [category.key, index]));
  return def.categories
    .filter((category) => (counts.get(category.key) || 0) > 0)
    .map((category) => ({ ...category, count: counts.get(category.key) || 0 }))
    .sort((a, b) => {
      if (a.key === 'uncategorized' && b.key !== 'uncategorized') return 1;
      if (b.key === 'uncategorized' && a.key !== 'uncategorized') return -1;
      if (b.count !== a.count) return b.count - a.count;
      return (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999);
    });
}

/**
 * 计算归档方案，不触发任何写操作。
 * 传入的 tracks 必须已带 categoryKey（classifyLibrary 的输出）。
 */
export function computePlan({
  tracks,
  scheme,
  includedKeys,
  state,
  playlists,
  currentTracks,
}) {
  const def = getSchemeDefinition(scheme);
  const categoryMap = new Map(def.categories.map((category) => [category.key, category]));
  const groups = categoryGroupOrder(tracks, scheme);
  const availableKeys = groups.map((group) => group.key);
  const defaultIncluded = availableKeys.filter((key) => key !== 'uncategorized');
  const selectedKeys =
    includedKeys === undefined
      ? defaultIncluded
      : availableKeys.filter((key) => includedKeys.includes(key));
  const selectedSet = new Set(selectedKeys);
  const trackIdsInOrder = tracks.map((track) => String(track.id));
  const trackIndex = new Map(trackIdsInOrder.map((id, index) => [id, index]));
  const targetMap = new Map(tracks.map((track) => [String(track.id), track.categoryKey]));
  const trackById = new Map(tracks.map((track) => [String(track.id), track]));
  const playlistById = new Map(playlists.map((playlist) => [String(playlist.id), playlist]));
  const reservedIds = new Set(
    Object.values(state.managed || {})
      .map((entry) => String(entry?.playlistId || ''))
      .filter(Boolean),
  );
  const managedPlaylistIds = new Set(
    Object.entries(state.managed || {})
      .filter(([stateKey]) => stateKey.startsWith(`${scheme}:`))
      .map(([, entry]) => String(entry?.playlistId || ''))
      .filter(Boolean),
  );

  const items = [];
  for (const group of groups) {
    if (!selectedSet.has(group.key)) continue;
    const key = group.key;
    const category = categoryMap.get(key);
    const stateKey = `${scheme}:${key}`;
    const defaultName = `${PLAYLIST_PREFIX}${category.label}`;

    let action = 'create';
    let playlistId = null;
    let playlistName = defaultName;
    let orphan = false;

    const managed = state.managed?.[stateKey];
    if (managed?.playlistId && playlistById.has(String(managed.playlistId))) {
      action = 'reuse';
      playlistId = String(managed.playlistId);
      playlistName = playlistById.get(playlistId)?.name || managed.name || defaultName;
    } else {
      const orphanMatch = playlists.find(
        (playlist) =>
          playlist.name === defaultName &&
          !reservedIds.has(String(playlist.id)) &&
          !managedPlaylistIds.has(String(playlist.id)),
      );
      if (orphanMatch) {
        action = 'reuse';
        playlistId = String(orphanMatch.id);
        playlistName = orphanMatch.name;
        orphan = true;
      }
    }

    const current = playlistId
      ? new Set(currentTracks?.get(playlistId) || [])
      : new Set();
    const rawSynced = Array.isArray(state.synced?.[stateKey])
      ? state.synced[stateKey].map(String)
      : null;

    let synced;
    let baseSyncedIds = [];
    if (!playlistId) {
      synced = new Set();
    } else if (orphan || rawSynced === null) {
      synced = new Set(current);
      baseSyncedIds = [...current];
    } else {
      synced = new Set(rawSynced);
    }

    const targetIds = tracks
      .filter((track) => track.categoryKey === key)
      .map((track) => String(track.id));
    const addIds = targetIds.filter((id) => !current.has(id) && !synced.has(id));
    const alreadyCount = targetIds.filter((id) => current.has(id)).length;
    const skippedSyncedCount = targetIds.filter((id) => !current.has(id) && synced.has(id)).length;

    const removeIds = [...current]
      .filter((id) => {
        if (!synced.has(id)) return false;
        const target = targetMap.get(id);
        return Boolean(target && target !== key && selectedSet.has(target));
      })
      .sort((a, b) => (trackIndex.get(a) ?? 999999) - (trackIndex.get(b) ?? 999999));

    items.push({
      key,
      stateKey,
      label: category.label,
      color: category.color,
      action,
      playlistId,
      playlistName,
      targetName: playlistName,
      isNew: action === 'create',
      orphan,
      addIds,
      removeIds,
      alreadyCount,
      skippedSyncedCount,
      baseSyncedIds,
      targetCount: targetIds.length,
    });
  }

  const actionable = items.filter((item) => item.addIds.length + item.removeIds.length > 0);
  const summary = {
    selectedCount: selectedKeys.length,
    actionableCount: actionable.length,
    createCount: actionable.filter((item) => item.isNew).length,
    reuseCount: actionable.filter((item) => !item.isNew).length,
    addCount: items.reduce((sum, item) => sum + item.addIds.length, 0),
    removeCount: items.reduce((sum, item) => sum + item.removeIds.length, 0),
    alreadyCount: items.reduce((sum, item) => sum + item.alreadyCount, 0),
    skippedSyncedCount: items.reduce((sum, item) => sum + item.skippedSyncedCount, 0),
    pendingCount: actionable.reduce(
      (sum, item) => sum + item.addIds.length + item.removeIds.length,
      0,
    ),
  };

  return {
    scheme,
    includedKeys: selectedKeys,
    availableKeys,
    selection: {
      available: groups.map((group) => ({
        key: group.key,
        label: group.label,
        color: group.color,
        count: group.count,
        selected: selectedSet.has(group.key),
      })),
      includedKeys: selectedKeys,
      uncategorizedCount: groups.find((group) => group.key === 'uncategorized')?.count || 0,
      uncategorizedSelected: selectedSet.has('uncategorized'),
    },
    items,
    summary,
    // 以下字段仅供 apply 使用，不直接下发前端。
    _tracksById: trackById,
  };
}

function sampleSongs(ids, tracksById, limit = 3) {
  return ids.slice(0, limit).map((id) => {
    const track = tracksById.get(String(id));
    return {
      id: String(id),
      name: track?.name || '未知歌曲',
      artist: track?.artist || '',
      cover: normalizeCover(track?.cover || '', 96),
    };
  });
}

function publicPlan(plan, { expiresAt, demo }) {
  return {
    planId: plan.planId,
    scheme: plan.scheme,
    includedKeys: plan.includedKeys,
    availableKeys: plan.availableKeys,
    selection: plan.selection,
    summary: plan.summary,
    demo,
    expiresAt,
    items: plan.items.map((item) => ({
      key: item.key,
      stateKey: item.stateKey,
      label: item.label,
      color: item.color,
      action: item.action,
      playlistId: item.playlistId,
      playlistName: item.playlistName,
      targetName: item.targetName,
      isNew: item.isNew,
      orphan: item.orphan,
      targetCount: item.targetCount,
      addCount: item.addIds.length,
      removeCount: item.removeIds.length,
      pendingCount: item.addIds.length + item.removeIds.length,
      alreadyCount: item.alreadyCount,
      skippedSyncedCount: item.skippedSyncedCount,
      addSamples: sampleSongs(item.addIds, plan._tracksById),
      removeSamples: sampleSongs(item.removeIds, plan._tracksById),
    })),
  };
}

/* ------------------------------- 预览入口 ------------------------------- */

export async function previewPlan({ uid, cookie, demo = false, scheme, includedKeys }) {
  prunePlans();
  if (includedKeys !== undefined && !Array.isArray(includedKeys)) {
    throw new PlannerError('includedKeys 必须是数组', 'BAD_REQUEST', 400);
  }
  if (scheme !== undefined && !SCHEME_IDS.includes(scheme)) {
    throw new PlannerError('不支持的分类方式', 'BAD_REQUEST', 400);
  }

  const payload = demo ? getDemoLatest() : getLatestAnalysis(uid);
  if (!payload) {
    throw new PlannerError('还没有可用的分析结果，请先扫描红心', 'NO_ANALYSIS', 409);
  }
  if (scheme && scheme !== payload.scheme) {
    throw new PlannerError('分类方式已更新，请刷新页面后重试', 'SCHEME_MISMATCH', 409);
  }
  const effectiveScheme = payload.scheme;
  const state = demo ? demoRuntime.state : getUserState(uid);
  const context = demo
    ? buildDemoContext(effectiveScheme)
    : await getRealContext(uid, cookie, effectiveScheme);

  const computed = computePlan({
    tracks: payload.tracks,
    scheme: effectiveScheme,
    includedKeys,
    state,
    playlists: context.playlists,
    currentTracks: context.currentTracks,
  });

  const planId = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + PLAN_TTL_MS;
  const internalPlan = {
    planId,
    uid: demo ? null : String(uid),
    demo: Boolean(demo),
    scheme: effectiveScheme,
    includedKeys: computed.includedKeys,
    availableKeys: computed.availableKeys,
    selection: computed.selection,
    summary: computed.summary,
    items: computed.items,
    knownPlaylistIds: context.playlists.map((playlist) => String(playlist.id)),
    _tracksById: computed._tracksById,
    createdAt: now,
    expiresAt,
    applying: false,
  };
  plans.set(planId, internalPlan);
  return publicPlan(internalPlan, { expiresAt, demo: Boolean(demo) });
}

/* ------------------------------- 执行申请 ------------------------------- */

function resultTemplate(item) {
  return {
    key: item.key,
    label: item.label,
    color: item.color,
    action: item.action,
    playlistId: item.playlistId,
    playlistName: item.playlistName || item.targetName,
    url: item.playlistId ? playlistUrl(item.playlistId) : null,
    added: 0,
    removed: 0,
    failedAdds: 0,
    failedRemovals: 0,
    error: null,
    isNew: item.isNew,
  };
}

function chunkIds(ids, size = PLAYBACK_ADD_CHUNK) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

function syncedSetFor(state, stateKey) {
  return new Set((state.synced?.[stateKey] || []).map(String));
}

function addToSynced(state, stateKey, ids) {
  if (!state.synced || typeof state.synced !== 'object' || Array.isArray(state.synced)) {
    state.synced = {};
  }
  const set = syncedSetFor(state, stateKey);
  for (const id of ids) set.add(String(id));
  state.synced[stateKey] = [...set];
}

function removeFromSynced(state, stateKey, ids) {
  if (!state.synced || typeof state.synced !== 'object' || Array.isArray(state.synced)) {
    state.synced = {};
  }
  const set = syncedSetFor(state, stateKey);
  for (const id of ids) set.delete(String(id));
  state.synced[stateKey] = [...set];
}

function aggregateResults(results) {
  return {
    created: results.filter((result) => result.action === 'create' && result.playlistId).length,
    reused: results.filter((result) => result.action === 'reuse' && result.playlistId).length,
    added: results.reduce((sum, result) => sum + result.added, 0),
    removed: results.reduce((sum, result) => sum + result.removed, 0),
    failedAdds: results.reduce((sum, result) => sum + result.failedAdds, 0),
    failedRemovals: results.reduce((sum, result) => sum + result.failedRemovals, 0),
    failedPlaylists: results.filter((result) => !result.playlistId).length,
  };
}

/**
 * 真实账号执行器。通过 api 注入网络调用，方便单元测试。
 * api: { createPlaylist(name, {excludeIds}), addTracks(pid, ids), removeTracks(pid, ids), saveState(state), sleep? }
 */
export async function executeRealPlan({
  plan,
  uid,
  state,
  api,
  sleepMs = WRITE_GAP_MS,
  rateRetryDelays = RATE_LIMIT_RETRY_DELAYS,
}) {
  if (!state.managed) state.managed = {};
  if (!state.synced) state.synced = {};

  const knownPlaylistIds = new Set((plan.knownPlaylistIds || []).map(String));
  const actionable = plan.items.filter((item) => item.addIds.length + item.removeIds.length > 0);
  const resultsByStateKey = new Map();
  const results = [];
  const failedAddIds = new Set();
  let authExpired = false;
  let rateLimited = false;
  let retried = 0;

  // 写入节流：每次请求之间至少间隔 sleepMs；遇到 405 时限流退避并重试同一操作。
  let currentGap = Math.max(0, Number(sleepMs) || 0);
  let lastWriteAt = 0;
  const retryDelays = Array.isArray(rateRetryDelays) ? rateRetryDelays : [];

  async function writeCall(operation) {
    let attempt = 0;
    while (true) {
      if (currentGap > 0 && lastWriteAt > 0) {
        const waitMs = currentGap - (Date.now() - lastWriteAt);
        if (waitMs > 0) await sleep(waitMs);
      }
      lastWriteAt = Date.now();
      try {
        return await operation();
      } catch (error) {
        if (!isRateLimitError(error) || attempt >= retryDelays.length) throw error;
        const delay = Math.max(0, Number(retryDelays[attempt]) || 0);
        attempt += 1;
        retried += 1;
        // 被限流后放慢后续写入节奏；等待完成后立即重试当前操作。
        if (currentGap > 0) {
          currentGap = Math.min(3000, Math.max(currentGap, 1200) * 1.5);
        }
        lastWriteAt = 0;
        if (delay > 0) await sleep(delay);
      }
    }
  }

  for (const item of actionable) {
    const result = resultTemplate(item);
    resultsByStateKey.set(item.stateKey, result);
    results.push(result);
    const stateKey = item.stateKey;
    const now = new Date().toISOString();

    try {
      let playlistId = item.playlistId;
      if (item.isNew) {
        const created = await writeCall(() =>
          api.createPlaylist(item.targetName, {
            excludeIds: [...knownPlaylistIds],
          }),
        );
        playlistId = String(created.id);
        if (!playlistId) {
          throw new PlannerError('新建歌单后未获得歌单 ID', 'CREATE_UNVERIFIED', 502);
        }
        knownPlaylistIds.add(playlistId);
      }
      if (!playlistId) {
        throw new PlannerError('缺少目标歌单 ID', 'PLAYLIST_MISSING', 500);
      }
      result.playlistId = String(playlistId);
      result.playlistName = item.playlistName || item.targetName;
      result.url = playlistUrl(playlistId);

      const existingManaged = state.managed[stateKey];
      state.managed[stateKey] = {
        playlistId: String(playlistId),
        name: result.playlistName,
        scheme: plan.scheme,
        key: item.key,
        createdAt: existingManaged?.createdAt || now,
        updatedAt: now,
      };

      if (item.isNew) {
        state.synced[stateKey] = [];
      } else if (!Array.isArray(state.synced[stateKey])) {
        state.synced[stateKey] = [...new Set((item.baseSyncedIds || []).map(String))];
      }
      if (typeof api.saveState === 'function') api.saveState(state);

      // 先加入新歌，确保「移动」时有新去处。
      const addIds = item.addIds || [];
      for (let i = 0; i < addIds.length; i += PLAYBACK_ADD_CHUNK) {
        const chunk = addIds.slice(i, i + PLAYBACK_ADD_CHUNK);
        try {
          await writeCall(() => api.addTracks(playlistId, chunk));
          addToSynced(state, stateKey, chunk);
          result.added += chunk.length;
          if (typeof api.saveState === 'function') api.saveState(state);
        } catch (error) {
          for (let j = i; j < addIds.length; j += 1) failedAddIds.add(String(addIds[j]));
          result.failedAdds += addIds.length - i;
          result.error = error?.message || '添加歌曲失败';
          if (isAuthError(error)) authExpired = true;
          else if (isRateLimitError(error)) rateLimited = true;
          break;
        }
      }
    } catch (error) {
      for (const id of item.addIds || []) failedAddIds.add(String(id));
      result.failedAdds = (item.addIds || []).length;
      result.error = error?.message || '创建歌单失败';
      if (isAuthError(error)) authExpired = true;
      else if (isRateLimitError(error)) rateLimited = true;
    }

    if (authExpired || rateLimited) break;
  }

  // 只有新歌成功加入新分类后，才把旧分类中的同一首歌移出。
  if (!authExpired && !rateLimited) {
    for (const item of actionable) {
      const result = resultsByStateKey.get(item.stateKey);
      if (!result || !result.playlistId) continue;
      const eligible = (item.removeIds || []).filter((id) => !failedAddIds.has(String(id)));
      if (!eligible.length) continue;
      for (let i = 0; i < eligible.length; i += PLAYBACK_ADD_CHUNK) {
        const chunk = eligible.slice(i, i + PLAYBACK_ADD_CHUNK);
        try {
          await writeCall(() => api.removeTracks(result.playlistId, chunk));
          removeFromSynced(state, item.stateKey, chunk);
          result.removed += chunk.length;
          if (typeof api.saveState === 'function') api.saveState(state);
        } catch (error) {
          result.failedRemovals += eligible.length - i;
          result.error = result.error ? `${result.error}；${error.message}` : error.message;
          if (isAuthError(error)) authExpired = true;
          else if (isRateLimitError(error)) rateLimited = true;
          break;
        }
      }
      if (authExpired || rateLimited) break;
    }
  }

  const aggregate = aggregateResults(results);
  if (aggregate.added + aggregate.removed > 0) {
    state.lastAppliedAt = new Date().toISOString();
    if (typeof api.saveState === 'function') api.saveState(state);
  }

  return {
    ...aggregate,
    authExpired,
    rateLimited,
    retried,
    results,
  };
}

export function executeDemoPlan({ plan, state }) {
  if (!state.managed) state.managed = {};
  if (!state.synced) state.synced = {};
  if (!state.playlistTracks) state.playlistTracks = {};

  const actionable = plan.items.filter((item) => item.addIds.length + item.removeIds.length > 0);
  const results = [];
  for (const item of actionable) {
    const result = resultTemplate(item);
    const stateKey = item.stateKey;
    const now = new Date().toISOString();
    const playlistId = item.playlistId || `demo-${plan.scheme}-${item.key}`;
    result.playlistId = playlistId;
    result.playlistName = item.playlistName || item.targetName;
    result.url = null;

    if (item.isNew) {
      state.managed[stateKey] = {
        playlistId,
        name: result.playlistName,
        scheme: plan.scheme,
        key: item.key,
        createdAt: now,
        updatedAt: now,
      };
      state.synced[stateKey] = [];
      state.playlistTracks[playlistId] = [];
    } else {
      if (!state.managed[stateKey]) {
        state.managed[stateKey] = {
          playlistId,
          name: result.playlistName,
          scheme: plan.scheme,
          key: item.key,
          createdAt: now,
          updatedAt: now,
        };
      }
      if (!Array.isArray(state.synced[stateKey])) {
        state.synced[stateKey] = [...new Set((item.baseSyncedIds || []).map(String))];
      }
      if (!Array.isArray(state.playlistTracks[playlistId])) {
        state.playlistTracks[playlistId] = [...state.synced[stateKey]];
      }
    }

    const trackSet = new Set(state.playlistTracks[playlistId].map(String));
    for (const id of item.addIds || []) {
      addToSynced(state, stateKey, [id]);
      trackSet.add(String(id));
      result.added += 1;
    }
    for (const id of item.removeIds || []) {
      removeFromSynced(state, stateKey, [id]);
      trackSet.delete(String(id));
      result.removed += 1;
    }
    state.playlistTracks[playlistId] = [...trackSet];
    results.push(result);
  }

  const aggregate = aggregateResults(results);
  if (aggregate.added + aggregate.removed > 0) {
    state.lastAppliedAt = new Date().toISOString();
  }
  return { ...aggregate, authExpired: false, rateLimited: false, retried: 0, results };
}

function buildApplyResponse(plan, result, { demo }) {
  const summary = {
    created: result.created,
    reused: result.reused,
    added: result.added,
    removed: result.removed,
    failedAdds: result.failedAdds,
    failedRemovals: result.failedRemovals,
    failedPlaylists: result.failedPlaylists,
    playlists: result.results,
  };
  const rateLimited = Boolean(result.rateLimited);
  const failed =
    result.failedAdds + result.failedRemovals + result.failedPlaylists > 0 ||
    result.authExpired ||
    rateLimited;
  return {
    ok: !failed,
    demo,
    planId: plan.planId,
    summary,
    authExpired: Boolean(result.authExpired),
    rateLimited,
    message: failed
      ? result.authExpired
        ? '登录已失效，部分操作未完成；重新登录后可再次整理'
        : rateLimited
          ? '网易云提示操作过于频繁，已保留完成部分；请等几分钟后重新预览继续'
          : '部分操作未完成，可重新预览并重试'
      : '归档完成',
  };
}

export async function applyPlan({ planId, uid, cookie, demo = false }) {
  prunePlans();
  const plan = plans.get(planId);
  if (!plan) {
    throw new PlannerError('归档方案已过期或已执行，请重新预览', 'PLAN_EXPIRED', 409);
  }
  if (Boolean(plan.demo) !== Boolean(demo)) {
    throw new PlannerError('归档方案与当前模式不匹配，请重新预览', 'PLAN_MISMATCH', 409);
  }
  if (!demo && String(plan.uid) !== String(uid)) {
    throw new PlannerError('归档方案与当前账号不匹配，请重新预览', 'PLAN_MISMATCH', 409);
  }
  if (plan.applying) {
    throw new PlannerError('方案正在执行中，请勿重复操作', 'PLAN_IN_PROGRESS', 409);
  }
  plan.applying = true;

  try {
    if (demo) {
      const result = executeDemoPlan({ plan, state: demoRuntime.state });
      plans.delete(planId);
      return buildApplyResponse(plan, result, { demo: true });
    }

    const state = getUserState(uid);
    const api = {
      createPlaylist: (name, options) => createPlaylist(name, cookie, options),
      addTracks: (playlistId, ids) => addTracksToPlaylist(playlistId, ids, cookie),
      removeTracks: (playlistId, ids) => removeTracksFromPlaylist(playlistId, ids, cookie),
      saveState: (nextState) => {
        saveUserState(uid, nextState);
      },
    };
    const result = await executeRealPlan({ plan, uid, state, api });
    plans.delete(planId);
    invalidatePlanContext(uid);
    return buildApplyResponse(plan, result, { demo: false });
  } catch (error) {
    plan.applying = false;
    throw error;
  }
}

export default {
  computePlan,
  previewPlan,
  applyPlan,
  executeRealPlan,
  executeDemoPlan,
  invalidatePlanContext,
};
