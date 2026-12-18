import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePlan,
  executeDemoPlan,
  executeRealPlan,
} from '../server/planner.js';

function makeTracks(entries) {
  return entries.map(([id, categoryKey]) => ({
    id,
    name: `歌曲 ${id}`,
    artist: '测试歌手',
    categoryKey,
  }));
}

function makeState({ managed = {}, synced = {} } = {}) {
  return { managed: { ...managed }, synced: { ...synced } };
}

function planWith({ tracks, includedKeys, state = makeState(), playlists = [], current = {} }) {
  const currentTracks = new Map(
    Object.entries(current).map(([playlistId, ids]) => [playlistId, new Set(ids)]),
  );
  return computePlan({
    tracks: makeTracks(tracks),
    scheme: 'genre',
    includedKeys,
    state,
    playlists,
    currentTracks,
  });
}

function itemFor(plan, key) {
  return plan.items.find((item) => item.key === key);
}

function createMockApi({ failCreate = false, failAddPids = [], failRemovePids = [], authAddPids = [] } = {}) {
  const calls = [];
  let nextId = 0;
  const api = {
    async createPlaylist(name, options) {
      calls.push({ op: 'create', name, options });
      if (failCreate) {
        const error = new Error('create failed');
        error.code = 'CREATE_FAILED';
        throw error;
      }
      nextId += 1;
      return { id: `new-${nextId}`, name };
    },
    async addTracks(pid, ids) {
      calls.push({ op: 'add', pid, ids: [...ids] });
      if (authAddPids.includes(pid)) {
        const error = new Error('unauthorized');
        error.code = 'AUTH_EXPIRED';
        throw error;
      }
      if (failAddPids.includes(pid)) throw new Error(`add failed: ${pid}`);
    },
    async removeTracks(pid, ids) {
      calls.push({ op: 'remove', pid, ids: [...ids] });
      if (failRemovePids.includes(pid)) throw new Error(`remove failed: ${pid}`);
    },
    saveState() {
      calls.push({ op: 'save' });
    },
  };
  return { api, calls };
}

test('首次归档：默认选中全部非待归类分类，全部新建歌单', () => {
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'pop_cn'],
      ['c', 'rock'],
      ['u', 'uncategorized'],
    ],
  });
  assert.deepEqual(plan.includedKeys, ['pop_cn', 'rock']);
  assert.equal(plan.summary.selectedCount, 2);
  assert.equal(plan.summary.createCount, 2);
  assert.equal(plan.summary.addCount, 3);
  assert.equal(plan.summary.removeCount, 0);
  assert.deepEqual(itemFor(plan, 'pop_cn').addIds, ['a', 'b']);
  assert.deepEqual(itemFor(plan, 'rock').addIds, ['c']);
  assert.equal(itemFor(plan, 'pop_cn').targetName, '红心归档｜华语流行');
  assert.equal(itemFor(plan, 'pop_cn').isNew, true);
  assert.equal(plan.selection.uncategorizedCount, 1);
  assert.equal(plan.selection.uncategorizedSelected, false);

  const withUncat = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['u', 'uncategorized'],
    ],
    includedKeys: ['pop_cn', 'uncategorized'],
  });
  assert.equal(withUncat.summary.createCount, 2);
  assert.equal(withUncat.summary.addCount, 2);
  assert.deepEqual(itemFor(withUncat, 'uncategorized').addIds, ['u']);
});

test('复用已有歌单：已存在歌曲跳过，之前手动移出的歌曲不会被加回', () => {
  const state = makeState({
    managed: { 'genre:pop_cn': { playlistId: 'p1', name: '旧名字' } },
    synced: { 'genre:pop_cn': ['a', 'm'] }, // m 曾加入过，但被手动移出了
  });
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'pop_cn'],
      ['m', 'pop_cn'],
    ],
    state,
    playlists: [{ id: 'p1', name: '我改过的华语歌单' }],
    current: { p1: ['a'] },
  });
  const item = itemFor(plan, 'pop_cn');
  assert.equal(item.action, 'reuse');
  assert.equal(item.playlistId, 'p1');
  assert.equal(item.targetName, '我改过的华语歌单');
  assert.deepEqual(item.addIds, ['b']);
  assert.equal(item.alreadyCount, 1);
  assert.equal(item.skippedSyncedCount, 1);
  assert.equal(plan.summary.createCount, 0);
  assert.equal(plan.summary.reuseCount, 1);
  assert.equal(plan.summary.addCount, 1);

  // 当前歌单为空且记录里只有 a：a 被手动移出后不会重新加回
  const plan2 = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'pop_cn'],
    ],
    state: makeState({
      managed: { 'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' } },
      synced: { 'genre:pop_cn': ['a'] },
    }),
    playlists: [{ id: 'p1', name: '红心归档｜华语流行' }],
    current: { p1: [] },
  });
  const item2 = itemFor(plan2, 'pop_cn');
  assert.deepEqual(item2.addIds, ['b']);
  assert.equal(item2.skippedSyncedCount, 1);
  assert.equal(item2.alreadyCount, 0);
});

test('同名歌单接管：状态丢失时可复用「红心归档｜…」歌单，不重复添加', () => {
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'pop_cn'],
    ],
    state: makeState(),
    playlists: [{ id: 'p9', name: '红心归档｜华语流行' }],
    current: { p9: ['a'] },
  });
  const item = itemFor(plan, 'pop_cn');
  assert.equal(item.action, 'reuse');
  assert.equal(item.orphan, true);
  assert.equal(item.playlistId, 'p9');
  assert.deepEqual(item.addIds, ['b']);
  assert.deepEqual(item.baseSyncedIds, ['a']);
  assert.equal(plan.summary.createCount, 0);
  assert.equal(plan.summary.reuseCount, 1);
});

test('改归类后：新歌单新增，旧歌单移出；排除目标分类时不动旧歌单', () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': ['a'], 'genre:rock': [] },
  });
  const base = {
    tracks: [
      ['a', 'rock'],
      ['b', 'pop_cn'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: ['a'], p2: [] },
  };
  const plan = planWith(base);
  assert.deepEqual(itemFor(plan, 'pop_cn').addIds, ['b']);
  assert.deepEqual(itemFor(plan, 'pop_cn').removeIds, ['a']);
  assert.deepEqual(itemFor(plan, 'rock').addIds, ['a']);
  assert.deepEqual(itemFor(plan, 'rock').removeIds, []);
  assert.equal(plan.summary.addCount, 2);
  assert.equal(plan.summary.removeCount, 1);
  assert.equal(plan.summary.reuseCount, 2);

  // 只选了华语流行：摇滚不写入，因此也不能把 a 从华语歌单移出
  const popOnly = planWith({ ...base, includedKeys: ['pop_cn'] });
  assert.equal(popOnly.items.length, 1);
  assert.deepEqual(itemFor(popOnly, 'pop_cn').addIds, ['b']);
  assert.deepEqual(itemFor(popOnly, 'pop_cn').removeIds, []);
  assert.equal(popOnly.summary.removeCount, 0);

  // 两者都不选
  const none = planWith({ ...base, includedKeys: [] });
  assert.equal(none.items.length, 0);
  assert.equal(none.summary.selectedCount, 0);
  assert.equal(none.summary.pendingCount, 0);
});

test('手动加进歌单但不在同步记录里的歌曲不会被移出', () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': ['a'], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'rock'],
      ['m', 'rock'],
      ['b', 'pop_cn'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: ['a', 'm'], p2: [] },
  });
  const pop = itemFor(plan, 'pop_cn');
  assert.deepEqual(pop.removeIds, ['a'], '只有同步记录里的 a 会被移出，手动加的 m 保留');
  assert.deepEqual(itemFor(plan, 'rock').addIds, ['a', 'm']);
});

test('已全部归档时没有待执行动作', () => {
  const state = makeState({
    managed: { 'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' } },
    synced: { 'genre:pop_cn': ['a'] },
  });
  const plan = planWith({
    tracks: [['a', 'pop_cn']],
    state,
    playlists: [{ id: 'p1', name: '红心归档｜华语流行' }],
    current: { p1: ['a'] },
  });
  assert.equal(plan.summary.pendingCount, 0);
  assert.equal(plan.summary.actionableCount, 0);
  assert.equal(plan.items[0].addIds.length + plan.items[0].removeIds.length, 0);
  assert.equal(plan.items[0].alreadyCount, 1);
});

test('executeRealPlan：先加入新歌单，再从旧歌单移出，并持久化同步记录', async () => {
  const tracks = [
    ['a', 'rock'],
    ['b', 'pop_cn'],
    ['c', 'rock'],
  ];
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': ['a'], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks,
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: ['a'], p2: [] },
  });
  const { api, calls } = createMockApi();
  const result = await executeRealPlan({ plan, uid: 'u1', state, api, sleepMs: 0 });

  assert.equal(result.authExpired, false);
  assert.equal(result.created, 0);
  assert.equal(result.reused, 2);
  assert.equal(result.added, 3);
  assert.equal(result.removed, 1);
  assert.equal(result.failedAdds, 0);
  assert.equal(result.failedRemovals, 0);

  const mutations = calls.filter((call) => call.op !== 'save');
  assert.deepEqual(mutations, [
    { op: 'add', pid: 'p2', ids: ['a', 'c'] },
    { op: 'add', pid: 'p1', ids: ['b'] },
    { op: 'remove', pid: 'p1', ids: ['a'] },
  ]);
  assert.deepEqual(state.synced['genre:pop_cn'], ['b']);
  assert.deepEqual(state.synced['genre:rock'], ['a', 'c']);
  assert.ok(state.lastAppliedAt, '应记录最近归档时间');
});

test('executeRealPlan：添加失败时不会把歌曲从旧歌单移出', async () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': ['a'], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'rock'],
      ['b', 'pop_cn'],
      ['c', 'rock'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: ['a'], p2: [] },
  });
  const { api, calls } = createMockApi({ failAddPids: ['p2'] });
  const result = await executeRealPlan({ plan, uid: 'u1', state, api, sleepMs: 0 });

  assert.equal(result.added, 1);
  assert.equal(result.failedAdds, 2);
  assert.equal(result.removed, 0);
  assert.equal(result.failedRemovals, 0);
  assert.equal(calls.filter((call) => call.op === 'remove').length, 0);
  assert.deepEqual(state.synced['genre:pop_cn'], ['a', 'b']);
  assert.deepEqual(state.synced['genre:rock'], []);
  assert.ok(result.results.find((item) => item.key === 'rock').error);
});

test('executeRealPlan：新建歌单失败时跳过该分类，也不移出旧歌单里的歌', async () => {
  const state = makeState({
    managed: { 'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' } },
    synced: { 'genre:pop_cn': ['a'] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'rock'],
      ['b', 'pop_cn'],
    ],
    state,
    playlists: [{ id: 'p1', name: '红心归档｜华语流行' }],
    current: { p1: ['a'] },
  });
  const { api, calls } = createMockApi({ failCreate: true });
  const result = await executeRealPlan({ plan, uid: 'u1', state, api, sleepMs: 0 });

  assert.equal(result.created, 0);
  assert.equal(result.reused, 1);
  assert.equal(result.failedPlaylists, 1);
  assert.equal(result.added, 1);
  assert.equal(result.failedAdds, 1);
  assert.equal(result.removed, 0);
  assert.equal(calls.filter((call) => call.op === 'remove').length, 0);
  assert.equal(state.managed['genre:rock'], undefined);
  assert.deepEqual(state.synced['genre:pop_cn'], ['a', 'b']);
  assert.equal(calls.find((call) => call.op === 'create').name, '红心归档｜摇滚');
});

test('executeRealPlan：登录失效时标记 authExpired 并保留已完成的部分', async () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': [], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'rock'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: [], p2: [] },
  });
  const { api } = createMockApi({ authAddPids: ['p2'] });
  const result = await executeRealPlan({ plan, uid: 'u1', state, api, sleepMs: 0 });

  assert.equal(result.authExpired, true);
  assert.equal(result.added, 1);
  assert.equal(result.failedAdds, 1);
  assert.equal(result.removed, 0);
  assert.deepEqual(state.synced['genre:pop_cn'], ['a']);
  assert.deepEqual(state.synced['genre:rock'], []);
});

test('executeRealPlan：移出旧分类失败时保留同步记录，下一次可重试', async () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': ['a'], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'rock'],
      ['b', 'pop_cn'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: ['a'], p2: [] },
  });
  const { api } = createMockApi({ failRemovePids: ['p1'] });
  const result = await executeRealPlan({ plan, uid: 'u1', state, api, sleepMs: 0 });

  assert.equal(result.added, 2);
  assert.equal(result.removed, 0);
  assert.equal(result.failedRemovals, 1);
  assert.equal(result.authExpired, false);
  assert.deepEqual(state.synced['genre:pop_cn'], ['a', 'b']);
  assert.deepEqual(state.synced['genre:rock'], ['a']);

  // 重试预览：新歌已加入摇滚，只剩把 a 从华语歌单移出
  const retryPlan = planWith({
    tracks: [
      ['a', 'rock'],
      ['b', 'pop_cn'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: ['a', 'b'], p2: ['a'] },
  });
  assert.equal(retryPlan.summary.addCount, 0);
  assert.deepEqual(itemFor(retryPlan, 'pop_cn').removeIds, ['a']);
  assert.equal(retryPlan.summary.pendingCount, 1);
});

test('executeRealPlan：遇到操作频繁（405）时立即停止继续写入，保留已完成部分', async () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': [], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'rock'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: [], p2: [] },
  });
  const calls = [];
  const api = {
    async createPlaylist(name) {
      calls.push({ op: 'create', name });
      return { id: 'new', name };
    },
    async addTracks(pid, ids) {
      calls.push({ op: 'add', pid, ids: [...ids] });
      const error = new Error('操作过于频繁，请稍后再试');
      error.code = '405';
      throw error;
    },
    async removeTracks(pid, ids) {
      calls.push({ op: 'remove', pid, ids: [...ids] });
    },
    saveState() {},
  };
  const result = await executeRealPlan({
    plan,
    uid: 'u1',
    state,
    api,
    sleepMs: 0,
    rateRetryDelays: [],
  });

  assert.equal(result.rateLimited, true);
  assert.equal(result.authExpired, false);
  assert.equal(result.added, 0);
  assert.equal(result.removed, 0);
  assert.equal(result.failedAdds, 1);
  assert.equal(calls.filter((call) => call.op === 'add').length, 1, '限流后不应继续请求后面的分类');
  assert.equal(calls.filter((call) => call.op === 'remove').length, 0);
  assert.deepEqual(state.synced['genre:pop_cn'], []);
  assert.equal(state.managed['genre:pop_cn'].playlistId, 'p1');
});

test('executeRealPlan：遇到 405 会自动等待并重试同一操作，恢复后继续完成', async () => {
  const state = makeState({
    managed: {
      'genre:pop_cn': { playlistId: 'p1', name: '红心归档｜华语流行' },
      'genre:rock': { playlistId: 'p2', name: '红心归档｜摇滚' },
    },
    synced: { 'genre:pop_cn': [], 'genre:rock': [] },
  });
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'rock'],
    ],
    state,
    playlists: [
      { id: 'p1', name: '红心归档｜华语流行' },
      { id: 'p2', name: '红心归档｜摇滚' },
    ],
    current: { p1: [], p2: [] },
  });
  const calls = [];
  let failedOnce = false;
  const api = {
    async createPlaylist(name) {
      return { id: 'new', name };
    },
    async addTracks(pid, ids) {
      calls.push({ op: 'add', pid, ids: [...ids] });
      if (pid === 'p1' && !failedOnce) {
        failedOnce = true;
        const error = new Error('操作过于频繁，请稍后再试');
        error.code = '405';
        throw error;
      }
    },
    async removeTracks(pid, ids) {
      calls.push({ op: 'remove', pid, ids: [...ids] });
    },
    saveState() {},
  };
  const result = await executeRealPlan({
    plan,
    uid: 'u1',
    state,
    api,
    sleepMs: 0,
    rateRetryDelays: [0],
  });

  assert.equal(result.rateLimited, false);
  assert.equal(result.authExpired, false);
  assert.equal(result.retried, 1);
  assert.equal(result.added, 2);
  assert.equal(result.failedAdds, 0);
  assert.deepEqual(
    calls.filter((call) => call.op === 'add'),
    [
      { op: 'add', pid: 'p1', ids: ['a'] },
      { op: 'add', pid: 'p1', ids: ['a'] },
      { op: 'add', pid: 'p2', ids: ['b'] },
    ],
  );
  assert.deepEqual(state.synced['genre:pop_cn'], ['a']);
  assert.deepEqual(state.synced['genre:rock'], ['b']);
});

test('executeDemoPlan：模拟生成歌单与进度记录，第二次预览无需操作', () => {
  const state = { managed: {}, synced: {}, playlistTracks: {} };
  const plan = planWith({
    tracks: [
      ['a', 'pop_cn'],
      ['b', 'rock'],
    ],
    state,
  });
  const result = executeDemoPlan({ plan, state });
  assert.equal(result.added, 2);
  assert.equal(result.created, 2);
  assert.equal(state.lastAppliedAt.length > 0, true);
  assert.equal(Object.keys(state.managed).length, 2);
  assert.deepEqual(state.playlistTracks['demo-genre-pop_cn'], ['a']);
  assert.deepEqual(state.playlistTracks['demo-genre-rock'], ['b']);

  const currentTracks = new Map(
    Object.entries(state.playlistTracks).map(([id, ids]) => [id, new Set(ids)]),
  );
  const secondPlan = computePlan({
    tracks: makeTracks([
      ['a', 'pop_cn'],
      ['b', 'rock'],
    ]),
    scheme: 'genre',
    state,
    playlists: Object.entries(state.managed).map(([stateKey, entry]) => ({
      id: entry.playlistId,
      name: entry.name,
      _stateKey: stateKey,
    })),
    currentTracks,
  });
  assert.equal(secondPlan.summary.pendingCount, 0);
});
