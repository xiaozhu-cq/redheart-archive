import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempData = fs.mkdtempSync(path.join(os.tmpdir(), 'redheart-test-'));
fs.copyFileSync(path.join(ROOT, 'data', 'demo-tracks.json'), path.join(tempData, 'demo-tracks.json'));

let child = null;
let baseUrl = '';
let logs = '';
const DEMO = { 'X-Demo-Mode': '1' };

async function startChild() {
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: '0',
      HEART_ARCHIVE_DATA_DIR: tempData,
      HEART_ARCHIVE_OPEN: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server start timeout:\n${logs}`)), 15000);
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString();
      const match = logs.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match && !baseUrl) {
        baseUrl = match[0];
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => {
      if (!baseUrl) {
        clearTimeout(timer);
        reject(new Error(`server exited (${code}):\n${logs}`));
      }
    });
  });
}

async function req(pathname, { method = 'GET', body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: response.status, headers: response.headers, data, text };
}

before(async () => {
  await startChild();
});

after(async () => {
  if (child && !child.killed) {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  fs.rmSync(tempData, { recursive: true, force: true });
});

test('静态资源、健康检查与安全响应头', async () => {
  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.app, '红心归档');
  assert.equal(health.data.version, '1.1.1');

  const index = await req('/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(index.headers.get('x-frame-options'), 'DENY');
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
  assert.match(index.text, /红心归档/);
  assert.match(index.text, /app\.js/);

  const appJs = await req('/app.js');
  assert.equal(appJs.status, 200);
  assert.match(appJs.text, /start-demo/);

  const spa = await req('/some/spa/route');
  assert.equal(spa.status, 200);
  assert.match(spa.text, /id="app"/);

  const unknownApi = await req('/api/does-not-exist');
  assert.equal(unknownApi.status, 404);
  assert.equal(unknownApi.data.error.code, 'NOT_FOUND');

  const session = await req('/api/session');
  assert.equal(session.status, 200);
  assert.equal(session.data.loggedIn, false);
  assert.equal(session.data.demoAvailable, true);
});

test('未登录时真实接口返回 401，Cookie 缺失凭据返回 400', async () => {
  const latest = await req('/api/analysis/latest');
  assert.equal(latest.status, 401);
  assert.equal(latest.data.error.code, 'AUTH_REQUIRED');

  const scan = await req('/api/analysis', { method: 'POST', body: {} });
  assert.equal(scan.status, 401);

  const preview = await req('/api/plan/preview', { method: 'POST', body: {} });
  assert.equal(preview.status, 401);

  const apply = await req('/api/plan/apply', { method: 'POST', body: { planId: 'x' } });
  assert.equal(apply.status, 401);

  const missing = await req('/api/auth/cookie', { method: 'POST', body: { cookie: 'foo=bar' } });
  assert.equal(missing.status, 400);
  assert.match(missing.data.error.message, /MUSIC_U/);

  const empty = await req('/api/auth/cookie', { method: 'POST', body: { cookie: '' } });
  assert.equal(empty.status, 400);

  const unknownPlan = await req('/api/plan/apply', {
    method: 'POST',
    headers: DEMO,
    body: { planId: 'not-a-real-plan' },
  });
  assert.equal(unknownPlan.status, 409);
  assert.equal(unknownPlan.data.error.code, 'PLAN_EXPIRED');

  const invalidScheme = await req('/api/analysis/scheme', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'nope' },
  });
  assert.equal(invalidScheme.status, 400);
  assert.equal(invalidScheme.data.error.code, 'BAD_REQUEST');

  const badMove = await req('/api/analysis/move', {
    method: 'POST',
    headers: DEMO,
    body: {},
  });
  assert.equal(badMove.status, 400);
});

test('仅允许本机 Host 与同源写入请求', async () => {
  const port = new URL(baseUrl).port;
  const hostResult = await new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/health',
        method: 'GET',
        headers: { Host: 'evil.example' },
      },
      (response) => {
        let body = '';
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode, body }));
      },
    );
    request.on('error', reject);
    request.end();
  });
  assert.equal(hostResult.status, 403);
  assert.match(hostResult.body, /FORBIDDEN_HOST/);

  const badOrigin = await req('/api/auth/logout', {
    method: 'POST',
    headers: { Origin: 'http://evil.example' },
  });
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.data.error.code, 'FORBIDDEN_ORIGIN');

  const goodOrigin = await req('/api/auth/logout', {
    method: 'POST',
    headers: { Origin: baseUrl },
  });
  assert.equal(goodOrigin.status, 200);
});

test('演示模式端到端：扫描、预览、归档、移动与分类切换', async () => {
  // 尚未开始演示时，读取结果应为 404
  const before = await req('/api/analysis/latest', { headers: DEMO });
  assert.equal(before.status, 404);
  assert.equal(before.data.error.code, 'NO_ANALYSIS');

  // 1. 生成演示分析（fast 模式同步完成）
  const jobRes = await req('/api/analysis', {
    method: 'POST',
    headers: DEMO,
    body: { demo: true, fast: true },
  });
  assert.equal(jobRes.status, 200);
  assert.equal(jobRes.data.status, 'done');
  assert.equal(jobRes.data.total, 90);
  assert.equal(jobRes.data.processed, 90);

  // 2. 读取分析结果
  const latest = await req('/api/analysis/latest', { headers: DEMO });
  assert.equal(latest.status, 200);
  const payload = latest.data;
  assert.equal(payload.demo, true);
  assert.equal(payload.scheme, 'genre');
  assert.equal(payload.tracks.length, 90);
  assert.equal(payload.groups.length, 18);
  assert.equal(payload.stats.total, 90);
  assert.equal(payload.stats.archivedCount, 0);
  assert.equal(payload.stats.uncategorized, 0);
  assert.ok(payload.managedPlaylists.length === 0);
  assert.equal(payload.schemes.length, 2);

  // 3. 预览全量方案
  const preview1 = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'genre' },
  });
  assert.equal(preview1.status, 200);
  assert.equal(preview1.data.summary.createCount, 18);
  assert.equal(preview1.data.summary.addCount, 90);
  assert.equal(preview1.data.summary.pendingCount, 90);
  assert.equal(preview1.data.items.length, 18);
  assert.equal(preview1.data.items[0].targetName, '红心归档｜华语流行');
  assert.ok(preview1.data.items[0].addSamples.length > 0);
  const fullPlanId = preview1.data.planId;

  // 4. 预览部分选择
  const availableKeys = payload.groups.map((group) => group.key);
  const previewPartial = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'genre', includedKeys: availableKeys.filter((key) => key !== 'guofeng') },
  });
  assert.equal(previewPartial.status, 200);
  assert.equal(previewPartial.data.summary.createCount, 17);
  assert.equal(previewPartial.data.summary.addCount, 86);
  assert.equal(previewPartial.data.includedKeys.includes('guofeng'), false);
  assert.equal(previewPartial.data.includedKeys.includes('uncategorized'), false);

  // 5. 执行归档
  const apply1 = await req('/api/plan/apply', {
    method: 'POST',
    headers: DEMO,
    body: { planId: fullPlanId },
  });
  assert.equal(apply1.status, 200);
  assert.equal(apply1.data.ok, true);
  assert.equal(apply1.data.summary.created, 18);
  assert.equal(apply1.data.summary.added, 90);
  assert.equal(apply1.data.summary.failedAdds, 0);
  assert.equal(apply1.data.summary.playlists.length, 18);

  // 同一方案不能重复执行
  const replay = await req('/api/plan/apply', {
    method: 'POST',
    headers: DEMO,
    body: { planId: fullPlanId },
  });
  assert.equal(replay.status, 409);
  assert.equal(replay.data.error.code, 'PLAN_EXPIRED');

  // 6. 归档后的状态
  const afterApply = (await req('/api/analysis/latest', { headers: DEMO })).data;
  assert.equal(afterApply.stats.archivedCount, 90);
  assert.equal(afterApply.managedPlaylists.length, 18);
  assert.equal(afterApply.tracks.every((track) => track.archived), true);
  assert.ok(afterApply.lastAppliedAt);
  assert.equal(afterApply.groups.find((group) => group.key === 'pop_cn').archivedCount, 18);

  // 7. 再次预览：无待执行动作
  const previewIdle = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'genre' },
  });
  assert.equal(previewIdle.status, 200);
  assert.equal(previewIdle.data.summary.pendingCount, 0);
  assert.equal(previewIdle.data.summary.actionableCount, 0);

  // 8. 手动把「晴天」改到摇滚
  const move = await req('/api/analysis/move', {
    method: 'POST',
    headers: DEMO,
    body: { trackId: '186016', categoryKey: 'rock' },
  });
  assert.equal(move.status, 200);
  const movedTrack = move.data.tracks.find((track) => track.id === '186016');
  assert.equal(movedTrack.categoryKey, 'rock');
  assert.equal(movedTrack.isOverride, true);
  assert.equal(movedTrack.autoCategoryKey, 'pop_cn');
  assert.equal(move.data.stats.archivedCount, 89);
  assert.equal(move.data.groups.find((group) => group.key === 'rock').count, 14);
  assert.equal(move.data.groups.find((group) => group.key === 'pop_cn').count, 17);
  assert.equal(move.data.managedPlaylists.find((item) => item.key === 'pop_cn').archivedCount, 17);

  // 9. 预览移动方案并执行
  const previewMove = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'genre' },
  });
  assert.equal(previewMove.status, 200);
  assert.equal(previewMove.data.summary.addCount, 1);
  assert.equal(previewMove.data.summary.removeCount, 1);
  assert.equal(previewMove.data.summary.createCount, 0);
  assert.equal(previewMove.data.summary.reuseCount, 2);
  const pendingItems = previewMove.data.items.filter((item) => item.pendingCount > 0);
  assert.equal(pendingItems.length, 2);
  assert.equal(previewMove.data.items.find((item) => item.key === 'pop_cn').removeCount, 1);
  assert.equal(previewMove.data.items.find((item) => item.key === 'rock').addCount, 1);

  const applyMove = await req('/api/plan/apply', {
    method: 'POST',
    headers: DEMO,
    body: { planId: previewMove.data.planId },
  });
  assert.equal(applyMove.status, 200);
  assert.equal(applyMove.data.ok, true);
  assert.equal(applyMove.data.summary.added, 1);
  assert.equal(applyMove.data.summary.removed, 1);
  assert.equal(applyMove.data.summary.created, 0);
  assert.equal(applyMove.data.summary.reused, 2);

  const afterMove = (await req('/api/analysis/latest', { headers: DEMO })).data;
  assert.equal(afterMove.stats.archivedCount, 90);
  assert.equal(afterMove.tracks.find((track) => track.id === '186016').archived, true);
  assert.equal(afterMove.managedPlaylists.find((item) => item.key === 'rock').archivedCount, 14);

  // 10. 恢复自动归类：不立即写入，但状态与预览回到待移动
  const reset = await req('/api/analysis/move', {
    method: 'POST',
    headers: DEMO,
    body: { trackId: '186016', reset: true },
  });
  assert.equal(reset.status, 200);
  const resetTrack = reset.data.tracks.find((track) => track.id === '186016');
  assert.equal(resetTrack.categoryKey, 'pop_cn');
  assert.equal(resetTrack.isOverride, false);
  assert.equal(reset.data.stats.archivedCount, 89);
  const previewMoveBack = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'genre' },
  });
  assert.equal(previewMoveBack.data.summary.addCount, 1);
  assert.equal(previewMoveBack.data.summary.removeCount, 1);

  // 11. 切换分类方式
  const mood = await req('/api/analysis/scheme', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'mood' },
  });
  assert.equal(mood.status, 200);
  assert.equal(mood.data.scheme, 'mood');
  assert.equal(mood.data.groups.length, 10);
  assert.equal(mood.data.stats.archivedCount, 0);
  assert.equal(mood.data.managedPlaylists.length, 0);
  assert.equal(mood.data.stats.uncategorized, 1);

  const moodPreview = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'mood' },
  });
  assert.equal(moodPreview.status, 200);
  assert.equal(moodPreview.data.summary.selectedCount, 9);
  assert.equal(moodPreview.data.summary.createCount, 9);
  assert.equal(moodPreview.data.summary.addCount, 89);
  assert.equal(moodPreview.data.includedKeys.includes('uncategorized'), false);

  // 勾选「待归类」后可一并归档
  const moodWithUncat = await req('/api/plan/preview', {
    method: 'POST',
    headers: DEMO,
    body: {
      scheme: 'mood',
      includedKeys: [...moodPreview.data.includedKeys, 'uncategorized'],
    },
  });
  assert.equal(moodWithUncat.status, 200);
  assert.equal(moodWithUncat.data.summary.createCount, 10);
  assert.equal(moodWithUncat.data.summary.addCount, 90);
  assert.equal(moodWithUncat.data.includedKeys.includes('uncategorized'), true);

  // 切回曲风：之前按曲风归档的歌单与记录仍在
  const backToGenre = await req('/api/analysis/scheme', {
    method: 'POST',
    headers: DEMO,
    body: { scheme: 'genre' },
  });
  assert.equal(backToGenre.status, 200);
  assert.equal(backToGenre.data.scheme, 'genre');
  assert.equal(backToGenre.data.managedPlaylists.length, 18);
  assert.equal(backToGenre.data.stats.archivedCount, 89);

  // 12. 重置演示
  const resetDemo = await req('/api/demo/reset', { method: 'POST', headers: DEMO });
  assert.equal(resetDemo.status, 200);
  const gone = await req('/api/analysis/latest', { headers: DEMO });
  assert.equal(gone.status, 404);
  assert.equal(gone.data.error.code, 'NO_ANALYSIS');
});
