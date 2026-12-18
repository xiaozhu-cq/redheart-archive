import fs from 'node:fs';
import { DEMO_TRACKS_FILE, PLAYLIST_PREFIX } from './config.js';

export function createEmptyDemoState() {
  return {
    version: 1,
    managed: {},
    synced: {},
    playlistTracks: {},
    lastAppliedAt: null,
    createdAt: new Date().toISOString(),
  };
}

export const demoRuntime = {
  analysis: null,
  state: createEmptyDemoState(),
};

export function getDemoRuntime() {
  return demoRuntime;
}

export function resetDemoRuntime() {
  demoRuntime.analysis = null;
  demoRuntime.state = createEmptyDemoState();
}

export function loadDemoTracks() {
  if (!fs.existsSync(DEMO_TRACKS_FILE)) {
    throw new Error('演示数据尚未生成，请运行 npm run demo:build');
  }
  const raw = JSON.parse(fs.readFileSync(DEMO_TRACKS_FILE, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.tracks;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('演示数据为空，请运行 npm run demo:build');
  }
  return list.map((track) => ({
    id: String(track.id),
    name: String(track.name || '未知歌曲'),
    artist: String(track.artist || '未知歌手'),
    artists: Array.isArray(track.artists) ? track.artists : [String(track.artist || '未知歌手')],
    album: String(track.album || ''),
    albumId: track.albumId ? String(track.albumId) : '',
    cover: String(track.cover || ''),
    duration: Number(track.duration || 0),
    genres: Array.isArray(track.genres) ? track.genres : [],
    tags: Array.isArray(track.tags) ? track.tags : [],
    wikiOk: track.wikiOk !== false,
  }));
}

export function demoPlaylistId(scheme, key) {
  return `demo-${scheme}-${key}`;
}

export function demoPlaylistName(label) {
  return `${PLAYLIST_PREFIX}${label}`;
}