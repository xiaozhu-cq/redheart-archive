/**
 * 真实账号只读演练（不会创建歌单、不会改动红心）。
 * 用法：
 *   HEART_ARCHIVE_DATA_DIR=/tmp/redheart-smoke node scripts/smoke-live.mjs --uid <公开用户 UID>
 * 可选：--cookie "MUSIC_U=..."（不传时尝试以游客身份读取公开数据，仅适合公开歌单）
 * 说明：只执行读取与方案预览；不会调用任何写入接口。
 */
import { startAnalysis, getJob, getLatestAnalysis, switchScheme } from '../server/analyzer.js';
import { previewPlan } from '../server/planner.js';

const args = process.argv.slice(2);
const getArg = (name) => {
  const index = args.indexOf(name);
  return index !== -1 ? args[index + 1] : undefined;
};

const uid = getArg('--uid');
const cookieText = getArg('--cookie') || '';
if (!uid) {
  console.error('请传入 --uid <UID>');
  process.exit(1);
}

const cookie = {};
for (const segment of cookieText.split(';')) {
  const trimmed = segment.trim();
  if (!trimmed) continue;
  const eq = trimmed.indexOf('=');
  if (eq > 0) cookie[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  console.log(`[smoke] 只读演练 UID=${uid}；不会写入任何歌单。`);
  const job = startAnalysis({ uid, cookie, demo: false });
  let lastProcessed = -1;
  let current = job;
  while (current.status === 'running') {
    if (current.processed !== lastProcessed) {
      lastProcessed = current.processed;
      console.log(
        `[progress] stage=${current.stage} ${current.processed}/${current.total || '?'} cached=${current.cached} failed=${current.failed}`,
      );
    }
    await sleep(2500);
    current = getJob(job.id) || current;
  }
  if (current.status !== 'done') {
    throw new Error(`扫描失败：${current.error?.code} ${current.error?.message}`);
  }
  const payload = getLatestAnalysis(uid);
  if (!payload) throw new Error('未读取到分析结果');
  console.log('[analysis] source:', payload.source.playlistName, 'tracks:', payload.tracks.length);
  console.log('[analysis] stats:', payload.stats);
  console.log(
    '[analysis] groups:',
    payload.groups.map((group) => `${group.label}:${group.count}`).join(' | '),
  );

  const plan = await previewPlan({ uid, cookie, demo: false, scheme: payload.scheme });
  console.log('[preview] summary:', plan.summary);
  console.log(
    '[preview] items:',
    plan.items
      .filter((item) => item.pendingCount > 0)
      .slice(0, 8)
      .map((item) => `${item.label}(${item.action}:+${item.addCount}/-${item.removeCount})`)
      .join(' | '),
  );

  const mood = switchScheme({ uid, scheme: 'mood' });
  console.log('[mood] groups:', mood.groups.map((group) => `${group.label}:${group.count}`).join(' | '));
  const moodPlan = await previewPlan({ uid, cookie, demo: false, scheme: 'mood' });
  console.log('[mood preview] summary:', moodPlan.summary);
  console.log('[smoke] 只读演练完成，未写入任何内容。');
}

main().catch((error) => {
  console.error('[smoke] 失败：', error?.message || error);
  process.exit(1);
});