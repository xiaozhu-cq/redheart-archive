import { createRequire } from 'node:module';
import { mapLimit, normalizeCover, sleep, toHttps, uniqueStrings } from './util.js';

const require = createRequire(import.meta.url);
const ncm = require('NeteaseCloudMusicApi');
const rawRequest = require('NeteaseCloudMusicApi/util/request');
const createOption = require('NeteaseCloudMusicApi/util/option');

const DEFAULT_TIMEOUT = 20000;
const SONG_CHUNK_SIZE = 400;

const COOKIE_ATTRIBUTES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'httponly',
  'secure',
  'samesite',
  'priority',
  'version',
  'comment',
  'discard',
]);

export class NeteaseError extends Error {
  constructor(message, { code = 'NETEASE_ERROR', status = 0, body = null } = {}) {
    super(message);
    this.name = 'NeteaseError';
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

export function isAuthError(error) {
  return error?.code === 'AUTH_EXPIRED' || error?.code === 301 || error?.code === '301';
}

export function isRateLimitError(error) {
  const code = String(error?.code ?? '');
  const bodyCode = String(error?.body?.code ?? '');
  return (
    code === 'RATE_LIMITED' ||
    ['405', '-460', '460'].includes(code) ||
    ['405', '-460', '460'].includes(bodyCode) ||
    /操作过于频繁|操作频繁|too many requests/i.test(String(error?.message || ''))
  );
}

function bodyCode(body) {
  if (!body || typeof body !== 'object') return null;
  if (body.code !== undefined && body.code !== null) return Number(body.code);
  if (body.body && typeof body.body === 'object' && body.body.code !== undefined) {
    return Number(body.body.code);
  }
  return null;
}

function errorMessageFromBody(body, fallback = '网易云接口返回异常') {
  if (!body || typeof body !== 'object') return fallback;
  return body.message || body.msg || body.body?.message || body.body?.msg || fallback;
}

export function toNeteaseError(error, fallback = '网易云接口请求失败') {
  if (error instanceof NeteaseError) return error;
  const body = error?.body && typeof error.body === 'object' ? error.body : error;
  const code = bodyCode(body);
  const status = Number(error?.status || 0);
  const message = errorMessageFromBody(body, error?.message || fallback);

  if (code === 301 || status === 301) {
    return new NeteaseError('登录已失效，请重新扫码登录', {
      code: 'AUTH_EXPIRED',
      status: 301,
      body,
    });
  }
  if (code === -460 || code === 460 || code === 405 || /操作过于频繁|操作频繁/i.test(message)) {
    return new NeteaseError('网易云提示操作过于频繁，请等几分钟再试；已完成的写入会保留', {
      code: 'RATE_LIMITED',
      status: 429,
      body,
    });
  }
  if (code === 404) {
    return new NeteaseError(message || '资源不存在', { code: 'NOT_FOUND', status: 404, body });
  }
  if (code === 502 || status === 502) {
    return new NeteaseError('网易云接口暂时不可用，请稍后重试', {
      code: 'UPSTREAM_UNAVAILABLE',
      status: 502,
      body,
    });
  }
  return new NeteaseError(message, {
    code: code === null ? 'NETEASE_ERROR' : String(code),
    status,
    body,
  });
}

async function callModule(name, params = {}, { timeout = DEFAULT_TIMEOUT } = {}) {
  const fn = ncm[name];
  if (typeof fn !== 'function') {
    throw new NeteaseError(`缺少网易云接口模块：${name}`, { code: 'INTERNAL_ERROR' });
  }
  try {
    const res = await fn({ ...params, timeout });
    const code = bodyCode(res?.body);
    if (code !== null && code !== 200 && code !== 803) {
      throw new NeteaseError(errorMessageFromBody(res.body), {
        code: code === 301 ? 'AUTH_EXPIRED' : String(code),
        status: res.status,
        body: res.body,
      });
    }
    return res;
  } catch (error) {
    throw toNeteaseError(error, `网易云接口 ${name} 请求失败`);
  }
}

async function rawCall(
  uri,
  data = {},
  { cookie = {}, crypto, timeout = DEFAULT_TIMEOUT, allowedCodes = [200, 803] } = {},
) {
  try {
    const res = await rawRequest(
      uri,
      { ...data },
      createOption({ cookie, crypto, timeout }),
    );
    const code = bodyCode(res?.body);
    if (code !== null && !allowedCodes.includes(code)) {
      throw new NeteaseError(errorMessageFromBody(res.body), {
        code: code === 301 ? 'AUTH_EXPIRED' : String(code),
        status: res.status,
        body: res.body,
      });
    }
    return res;
  } catch (error) {
    throw toNeteaseError(error, `网易云接口 ${uri} 请求失败`);
  }
}

/* ------------------------------- Cookie 工具 ------------------------------- */

export function parseCookiePairs(input) {
  const result = {};
  if (!input) return result;
  const parts = Array.isArray(input) ? input : [input];
  for (const part of parts) {
    const text = String(part || '');
    // Set-Cookie 通常包含属性，直接逐段扫描并过滤属性名。
    for (const segment of text.split(';')) {
      const trimmed = segment.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const name = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!name || COOKIE_ATTRIBUTES.has(name.toLowerCase())) continue;
      if (value === '') continue;
      result[name] = value;
    }
  }
  return result;
}

export function mergeCookies(...jars) {
  const result = {};
  for (const jar of jars) {
    if (!jar) continue;
    if (typeof jar === 'string') Object.assign(result, parseCookiePairs(jar));
    else if (typeof jar === 'object') Object.assign(result, jar);
  }
  return result;
}

export function pickLoginCookies(rawCookies) {
  const parsed = parseCookiePairs(rawCookies);
  return parsed;
}

export function importCookieText(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\s*cookie\s*:\s*/i, '')
    .trim();
  if (!cleaned) throw new NeteaseError('请粘贴 Cookie 内容', { code: 'BAD_REQUEST' });
  const jar = parseCookiePairs(cleaned);
  if (!jar.MUSIC_U && !jar.MUSIC_A) {
    throw new NeteaseError('Cookie 中缺少 MUSIC_U，请从已登录的网页版网易云复制完整 Cookie', {
      code: 'BAD_REQUEST',
    });
  }
  return jar;
}

/* -------------------------------- 登录相关 -------------------------------- */

export function normalizeProfile(payload) {
  const profile = payload?.profile || payload?.data?.profile;
  if (!profile?.userId) return null;
  return {
    uid: String(profile.userId),
    nickname: String(profile.nickname || '网易云用户'),
    avatarUrl: toHttps(profile.avatarUrl || ''),
    backgroundUrl: toHttps(profile.backgroundUrl || ''),
    signature: String(profile.signature || ''),
  };
}

export async function getAccount(cookieJar) {
  try {
    const res = await callModule('user_account', { cookie: cookieJar });
    const profile = normalizeProfile(res.body);
    if (profile) return profile;
  } catch (error) {
    if (isAuthError(error)) return null;
    // 继续尝试 login_status，避免单接口临时失败导致误判。
  }

  try {
    const res = await callModule('login_status', { cookie: cookieJar });
    return normalizeProfile(res.body);
  } catch (error) {
    if (isAuthError(error)) return null;
    throw error;
  }
}

export async function qrStart() {
  const keyRes = await callModule('login_qr_key', { cookie: {} }, { timeout: 20000 });
  const key = keyRes.body?.data?.unikey;
  if (!key) {
    throw new NeteaseError('未获取到二维码 key，请稍后重试', { code: 'QR_FAILED' });
  }
  const jar = parseCookiePairs(keyRes.cookie || []);
  const qrRes = await callModule(
    'login_qr_create',
    { key, qrimg: true, cookie: jar },
    { timeout: 20000 },
  );
  const qrurl = qrRes.body?.data?.qrurl;
  const qrimg = qrRes.body?.data?.qrimg;
  if (!qrurl || !qrimg) {
    throw new NeteaseError('二维码生成失败，请稍后重试', { code: 'QR_FAILED' });
  }
  return { key, qrurl, qrimg, jar };
}

/**
 * 返回 { code, message, jar, changed }。
 * code: 800 已过期 / 801 等待扫码 / 802 已扫码待确认 / 803 登录成功
 */
export async function qrCheck(key, cookieJar) {
  let res;
  try {
    res = await rawCall(
      '/api/login/qrcode/client/login',
      { key, type: 3 },
      { cookie: cookieJar, timeout: 15000, allowedCodes: [200, 800, 801, 802, 803] },
    );
  } catch (error) {
    // 二维码过期时上游有时直接返回错误码；转成可读的轮询状态。
    const code = Number(error?.body?.code ?? error?.code);
    if (code === 800) {
      return { code: 800, message: '二维码已过期，请刷新', jar: cookieJar, changed: false };
    }
    throw error;
  }
  const body = res.body || {};
  const code = Number(body.code);
  const newCookie = parseCookiePairs(res.cookie || []);
  const bodyCookie = parseCookiePairs(body.cookie || '');
  const jar = mergeCookies(cookieJar, newCookie, bodyCookie);
  const message = String(body.message || body.msg || '');
  return {
    code,
    message:
      message ||
      (code === 801
        ? '等待扫码'
        : code === 802
          ? '已扫码，请在手机上确认'
          : code === 803
            ? '授权登录成功'
            : ''),
    jar,
    changed: Object.keys(newCookie).length > 0 || Object.keys(bodyCookie).length > 0,
  };
}

export async function logout(cookieJar) {
  try {
    await callModule('logout', { cookie: cookieJar }, { timeout: 8000 });
  } catch {
    // 退出登录失败不影响本地清理。
  }
}

/* ------------------------------- 歌单 / 曲库 ------------------------------- */

function normalizePlaylist(playlist, uid) {
  return {
    id: String(playlist.id),
    name: String(playlist.name || ''),
    cover: toHttps(playlist.coverImgUrl || playlist.cover || ''),
    trackCount: Number(playlist.trackCount || 0),
    specialType: Number(playlist.specialType || 0),
    creatorId: String(playlist.creator?.userId ?? playlist.userId ?? uid),
    subscribed: playlist.subscribed === true,
    createTime: Number(playlist.createTime || 0),
    updateTime: Number(playlist.updateTime || 0),
    description: String(playlist.description || ''),
  };
}

export async function getAllUserPlaylists(uid, cookieJar) {
  const all = [];
  const seen = new Set();
  let offset = 0;
  const limit = 100;
  for (let page = 0; page < 60; page += 1) {
    const res = await callModule(
      'user_playlist',
      { uid: String(uid), limit, offset, cookie: cookieJar, timeout: 25000 },
      { timeout: 25000 },
    );
    const list = Array.isArray(res.body?.playlist) ? res.body.playlist : [];
    for (const playlist of list) {
      const id = String(playlist.id);
      if (seen.has(id)) continue;
      seen.add(id);
      all.push(normalizePlaylist(playlist, uid));
    }
    if (!list.length) break;
    if (res.body?.more === false) break;
    if (res.body?.more === undefined && list.length < limit) break;
    offset += limit;
  }
  return all;
}

export function findLikedPlaylist(playlists, uid) {
  return (
    playlists.find((p) => p.specialType === 5 && p.creatorId === String(uid)) ||
    playlists.find((p) => p.specialType === 5) ||
    playlists.find((p) => p.creatorId === String(uid) && /喜欢的音乐$/.test(p.name)) ||
    null
  );
}

export async function getCreatedPlaylists(uid, cookieJar) {
  const all = await getAllUserPlaylists(uid, cookieJar);
  return all.filter((p) => p.creatorId === String(uid) && p.specialType !== 5);
}

export function normalizeSong(song) {
  const artists = (song.ar || song.artists || [])
    .map((artist) => String(artist.name || '').trim())
    .filter(Boolean);
  const album = song.al || song.album || {};
  return {
    id: String(song.id),
    name: String(song.name || '未知歌曲'),
    artist: artists.join(' / ') || '未知歌手',
    artists,
    album: String(album.name || ''),
    albumId: album.id ? String(album.id) : '',
    cover: normalizeCover(album.picUrl || song.picUrl || '', 0),
    duration: Number(song.dt || song.duration || 0),
    genres: [],
    tags: [],
  };
}

export async function getLikedLibrary(uid, cookieJar) {
  const all = await getAllUserPlaylists(uid, cookieJar);
  const liked = findLikedPlaylist(all, uid);
  if (!liked) {
    throw new NeteaseError('没有找到「我喜欢的音乐」歌单，请确认账号状态', {
      code: 'LIKED_NOT_FOUND',
    });
  }

  const detailRes = await callModule(
    'playlist_detail',
    { id: liked.id, cookie: cookieJar, timeout: 30000 },
    { timeout: 30000 },
  );
  const playlist = detailRes.body?.playlist;
  if (!playlist) {
    throw new NeteaseError('读取红心歌单详情失败', { code: 'LIKED_NOT_FOUND' });
  }

  const rawTrackIds = Array.isArray(playlist.trackIds)
    ? playlist.trackIds.map((item) => String(item.id))
    : (playlist.tracks || []).map((item) => String(item.id));
  const trackIds = [...new Set(rawTrackIds.filter(Boolean))];

  const source = {
    uid: String(uid),
    playlistId: String(playlist.id || liked.id),
    playlistName: String(playlist.name || liked.name || '我喜欢的音乐'),
    cover: toHttps(playlist.coverImgUrl || liked.cover || ''),
    trackCount: Number(playlist.trackCount || liked.trackCount || trackIds.length),
    playlistTrackCount: trackIds.length,
    updateTime: Number(playlist.updateTime || liked.updateTime || 0),
    fetchedAt: new Date().toISOString(),
  };

  if (!trackIds.length) {
    return { source, tracks: [], missingCount: 0 };
  }

  const songMap = new Map();
  for (let i = 0; i < trackIds.length; i += SONG_CHUNK_SIZE) {
    const chunk = trackIds.slice(i, i + SONG_CHUNK_SIZE);
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await callModule(
          'song_detail',
          { ids: chunk.join(','), cookie: cookieJar, timeout: 30000 },
          { timeout: 30000 },
        );
        const songs = Array.isArray(res.body?.songs) ? res.body.songs : [];
        for (const song of songs) {
          const normalized = normalizeSong(song);
          if (normalized.id) songMap.set(normalized.id, normalized);
        }
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (isAuthError(error)) throw error;
        if (attempt < 2) await sleep(500 * (attempt + 1));
      }
    }
    if (lastError) throw lastError;
    if (i + SONG_CHUNK_SIZE < trackIds.length) await sleep(80);
  }

  const tracks = [];
  let missingCount = 0;
  for (const id of trackIds) {
    const song = songMap.get(id);
    if (song) tracks.push(song);
    else missingCount += 1;
  }

  return { source, tracks, missingCount };
}

/* ------------------------------- 歌曲百科 ------------------------------- */

export function parseWikiSummary(body) {
  const blocks = Array.isArray(body?.data?.blocks) ? body.data.blocks : [];
  const basic = blocks.find((block) => block.code === 'SONG_PLAY_ABOUT_SONG_BASIC');
  if (!basic) return { ok: false, genres: [], tags: [] };

  const creatives = Array.isArray(basic.creatives) ? basic.creatives : [];
  const titlesFor = (title) => {
    const creative = creatives.find((item) => item?.uiElement?.mainTitle?.title === title);
    const resources = Array.isArray(creative?.resources) ? creative.resources : [];
    return uniqueStrings(
      resources
        .map((resource) => resource?.uiElement?.mainTitle?.title)
        .filter((value) => typeof value === 'string'),
    );
  };

  return {
    ok: true,
    genres: titlesFor('曲风'),
    tags: titlesFor('推荐标签'),
  };
}

export async function getWikiMeta(songId) {
  const res = await callModule(
    'song_wiki_summary',
    { id: String(songId), cookie: {}, timeout: 20000 },
    { timeout: 20000 },
  );
  return parseWikiSummary(res.body);
}

/* ------------------------------- 歌单写入 ------------------------------- */

export async function getPlaylistTrackIds(playlistId, cookieJar) {
  let res;
  try {
    res = await callModule(
      'playlist_detail',
      { id: String(playlistId), cookie: cookieJar, timeout: 30000 },
      { timeout: 30000 },
    );
  } catch (error) {
    if (isAuthError(error)) throw error;
    if (error.code === 'NOT_FOUND') return null;
    throw error;
  }
  const playlist = res.body?.playlist;
  if (!playlist) return null;
  const ids = Array.isArray(playlist.trackIds)
    ? playlist.trackIds.map((item) => String(item.id))
    : (playlist.tracks || []).map((item) => String(item.id));
  return [...new Set(ids.filter(Boolean))];
}

export async function fetchPlaylistTrackIdMap(playlistIds, cookieJar) {
  const ids = [...new Set((playlistIds || []).map(String))];
  const entries = await mapLimit(ids, 4, async (id) => {
    try {
      const trackIds = await getPlaylistTrackIds(id, cookieJar);
      return [id, trackIds];
    } catch (error) {
      if (isAuthError(error)) throw error;
      if (error.code === 'NOT_FOUND') return [id, null];
      throw error;
    }
  });
  const map = new Map();
  for (const [id, trackIds] of entries) {
    if (trackIds) map.set(id, new Set(trackIds));
  }
  return map;
}

export async function createPlaylist(name, cookieJar, { excludeIds = [] } = {}) {
  const res = await callModule(
    'playlist_create',
    { name, privacy: 0, type: 'NORMAL', cookie: cookieJar },
    { timeout: 25000 },
  );
  const body = res.body || {};
  let id = body.id ?? body.playlist?.id ?? body.data?.id ?? body.pid ?? null;
  if (!id) {
    // 极少数情况下创建成功但响应没带 id：回查一次自己的歌单。
    await sleep(600);
    const uid = (await getAccount(cookieJar))?.uid;
    if (uid) {
      const exclude = new Set((excludeIds || []).map(String));
      const playlists = await getCreatedPlaylists(uid, cookieJar);
      const match = playlists
        .filter((p) => p.name === name && !exclude.has(p.id))
        .sort((a, b) => (b.createTime || 0) - (a.createTime || 0))[0];
      if (match) id = match.id;
    }
  }
  if (!id) {
    throw new NeteaseError('新建歌单成功但未能确认歌单 ID，请重新扫描后再试', {
      code: 'CREATE_UNVERIFIED',
    });
  }
  return { id: String(id), name };
}

export async function addTracksToPlaylist(playlistId, songIds, cookieJar) {
  const ids = (songIds || []).map(String).filter(Boolean);
  if (!ids.length) return { count: 0 };
  const res = await rawCall(
    '/api/playlist/manipulate/tracks',
    {
      op: 'add',
      pid: String(playlistId),
      trackIds: JSON.stringify(ids),
      imme: 'true',
    },
    { cookie: cookieJar, timeout: 30000 },
  );
  return { count: ids.length, body: res.body };
}

export async function removeTracksFromPlaylist(playlistId, songIds, cookieJar) {
  const ids = (songIds || []).map(String).filter(Boolean);
  if (!ids.length) return { count: 0 };
  const res = await rawCall(
    '/api/playlist/manipulate/tracks',
    {
      op: 'del',
      pid: String(playlistId),
      trackIds: JSON.stringify(ids),
      imme: 'true',
    },
    { cookie: cookieJar, timeout: 30000 },
  );
  return { count: ids.length, body: res.body };
}

export default {
  NeteaseError,
  qrStart,
  qrCheck,
  getAccount,
  getLikedLibrary,
  getCreatedPlaylists,
  getAllUserPlaylists,
  findLikedPlaylist,
  getWikiMeta,
  parseWikiSummary,
  getPlaylistTrackIds,
  fetchPlaylistTrackIdMap,
  createPlaylist,
  addTracksToPlaylist,
  removeTracksFromPlaylist,
  logout,
  importCookieText,
  parseCookiePairs,
  mergeCookies,
  isAuthError,
};
