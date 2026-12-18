import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const DATA_DIR = process.env.HEART_ARCHIVE_DATA_DIR
  ? path.resolve(process.env.HEART_ARCHIVE_DATA_DIR)
  : path.join(ROOT, 'data');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const USERS_DIR = path.join(DATA_DIR, 'users');
export const DEMO_TRACKS_FILE = path.join(DATA_DIR, 'demo-tracks.json');
export const SESSION_FILE = path.join(DATA_DIR, 'session.json');

export const APP_NAME = '红心归档';
export const APP_SUBTITLE = 'HEART ARCHIVE';
export const APP_VERSION = '1.1.1';
export const PLAYLIST_PREFIX = '红心归档｜';
export const PORT = Number(process.env.PORT || 5210);
export const HOST = '127.0.0.1';
export const DEFAULT_SCHEME = 'genre';
export const WIKI_CONCURRENCY = Math.max(2, Math.min(12, Number(process.env.WIKI_CONCURRENCY || 8)));
export const WIKI_CACHE_VERSION = 1;
export const PLAN_TTL_MS = 15 * 60 * 1000;
export const JOB_TTL_MS = 30 * 60 * 1000;
// 单次写入歌曲数：适度合并请求，减少触发网易云「操作过于频繁」的概率。
export const PLAYBACK_ADD_CHUNK = Math.min(
  500,
  Math.max(50, Number(process.env.HEART_ARCHIVE_ADD_CHUNK || 200)),
);
// 每次写入（创建歌单 / 添加 / 移出）之间的最小间隔。
export const WRITE_GAP_MS = Math.min(
  5000,
  Math.max(0, Number(process.env.HEART_ARCHIVE_WRITE_GAP_MS ?? 1200)),
);
// 遇到 405 / -460 限流时，同一操作自动等待后重试的间隔（最多 3 次）。
export const RATE_LIMIT_RETRY_DELAYS = [10000, 25000, 45000];

export const NETEASE_LIBRARY_URL = 'https://music.163.com/#/my/m/music/playlist';
export const playlistUrl = (id) => `https://music.163.com/playlist?id=${encodeURIComponent(String(id))}`;
