import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEME_DEFINITIONS,
  classifyGenre,
  classifyMood,
  classifyLibrary,
  getSchemesPayload,
} from '../server/classifier.js';

test('曲风：具体曲风优先于原声带，并按原始标签顺序取主曲风', () => {
  assert.equal(classifyGenre(['流行-华语流行']).categoryKey, 'pop_cn');
  // 稻香：华语流行在前、说唱在后，应进入华语流行
  assert.equal(classifyGenre(['流行-华语流行', '嘻哈说唱-流行说唱']).categoryKey, 'pop_cn');
  // Lemon：电视剧原声在前，但更具体的日本流行应胜出
  assert.equal(classifyGenre(['原声带-电视剧原声', '流行-日本流行']).categoryKey, 'pop_jp');
  // Summer：电影原声 + 轻音乐
  assert.equal(classifyGenre(['原声带-电影原声', '轻音乐-流行轻音乐']).categoryKey, 'easy');
  // 沧海一声笑：综艺原声 + 国风
  assert.equal(classifyGenre(['原声带-综艺原声', '国风-国风嘻哈', '国风-国风戏腔']).categoryKey, 'guofeng');
  // 只有原声带时才进入原声带
  assert.equal(classifyGenre(['原声带-电影原声']).categoryKey, 'ost');
  // 动画片原声 + 华语流行：按华语流行
  assert.equal(classifyGenre(['原声带-动画片原声', '流行-华语流行']).categoryKey, 'pop_cn');
});

test('曲风：各地区流行、摇滚、金属、民谣、爵士、古典、二次元映射', () => {
  assert.equal(classifyGenre(['流行-欧美流行']).categoryKey, 'pop_west');
  assert.equal(classifyGenre(['流行-KPop']).categoryKey, 'pop_kr');
  assert.equal(classifyGenre(['流行-粤语流行']).categoryKey, 'pop_yue');
  assert.equal(classifyGenre(['流行']).categoryKey, 'pop_general');
  assert.equal(classifyGenre(['流行-成人当代音乐']).categoryKey, 'pop_general');
  assert.equal(classifyGenre(['摇滚-流行摇滚', '流行']).categoryKey, 'rock');
  assert.equal(classifyGenre(['朋克-后硬核']).categoryKey, 'rock');
  assert.equal(classifyGenre(['金属-重金属']).categoryKey, 'metal');
  assert.equal(classifyGenre(['乡村']).categoryKey, 'folk');
  assert.equal(classifyGenre(['民谣-独立民谣']).categoryKey, 'folk');
  assert.equal(classifyGenre(['R&B-灵魂乐', '流行-欧美流行']).categoryKey, 'rnb');
  assert.equal(classifyGenre(['爵士-冷爵士']).categoryKey, 'jazz');
  assert.equal(classifyGenre(['古典-巴洛克时期']).categoryKey, 'classical');
  assert.equal(classifyGenre(['原声带-电影原声', '古典-当代古典音乐']).categoryKey, 'classical');
  assert.equal(classifyGenre(['二次元-动漫原声']).categoryKey, 'acg');
  assert.equal(classifyGenre(['二次元', '流行-日本流行']).categoryKey, 'acg');
  assert.equal(classifyGenre(['纯演奏音乐']).categoryKey, 'easy');
  assert.equal(classifyGenre(['世界乐器体裁-歌剧']).categoryKey, 'other');
});

test('曲风：无标签时进入待归类', () => {
  const result = classifyGenre([]);
  assert.equal(result.categoryKey, 'uncategorized');
  assert.equal(result.basis, 'none');
});

test('心情：常见的苦情/治愈/燃/派对/校园/婚礼标签可得到直观分类', () => {
  assert.equal(classifyMood(['苦情', '悲伤']).categoryKey, 'late_night');
  assert.equal(classifyMood(['抑郁', '悲伤']).categoryKey, 'late_night');
  assert.equal(classifyMood(['思念', '浪漫', '治愈', 'KTV', '放松']).categoryKey, 'heal');
  assert.equal(classifyMood(['治愈', '悲伤', '自信']).categoryKey, 'heal');
  assert.equal(classifyMood(['思念', '热血励志', '自信']).categoryKey, 'hype');
  assert.equal(classifyMood(['活力', '夜店', '酒吧', '狂欢', '欢快']).categoryKey, 'night');
  assert.equal(classifyMood(['活力', '狂欢', '欢快', '自信']).categoryKey, 'joy');
  assert.equal(classifyMood(['治愈', 'KTV', '校园', '放松', '欢快']).categoryKey, 'retro');
  assert.equal(classifyMood(['思念', '浪漫', '治愈', '婚礼', '旅游', '平静', '放松', '悲伤']).categoryKey, 'romance');
  assert.equal(classifyMood(['足球', '极限运动', '热血励志']).categoryKey, 'hype');
  assert.equal(classifyMood(['酒吧', '平静']).categoryKey, 'heal');
  assert.equal(classifyMood(['学习', 'KTV', '放松', '自信']).categoryKey, 'focus');
});

test('心情：无标签或标签不匹配时按曲风兜底，避免大量待归类', () => {
  const rock = classifyMood([], ['摇滚-流行摇滚']);
  assert.equal(rock.categoryKey, 'hype');
  assert.equal(rock.basis, 'fallback');
  assert.match(rock.reason, /按曲风推测/);

  const classical = classifyMood([], ['古典-古典主义时期']);
  assert.equal(classical.categoryKey, 'heal');

  const unknownPop = classifyMood(['未知标签'], ['流行-华语流行']);
  assert.equal(unknownPop.categoryKey, 'joy');
  assert.equal(unknownPop.basis, 'fallback');

  const unknownOst = classifyMood(['未知标签'], ['原声带-电影原声']);
  assert.equal(unknownOst.categoryKey, 'uncategorized');

  const noData = classifyMood([], []);
  assert.equal(noData.categoryKey, 'uncategorized');
  assert.equal(noData.basis, 'none');
});

test('classifyLibrary 应用手动覆盖，并保留自动分类信息', () => {
  const tracks = [
    { id: '1', name: 'A', genres: ['流行-华语流行'], tags: ['治愈'] },
    { id: '2', name: 'B', genres: ['摇滚-流行摇滚'], tags: ['热血励志'] },
    { id: '3', name: 'C', genres: ['古典'], tags: [] },
  ];
  const { tracks: enriched, groups } = classifyLibrary(tracks, 'genre', { 1: 'rock', 999: 'rock' });
  const a = enriched.find((track) => track.id === '1');
  assert.equal(a.categoryKey, 'rock');
  assert.equal(a.isOverride, true);
  assert.equal(a.autoCategoryKey, 'pop_cn');
  assert.equal(a.reason, '手动调整');
  assert.equal(enriched.find((track) => track.id === '2').categoryKey, 'rock');
  assert.equal(enriched.find((track) => track.id === '3').categoryKey, 'classical');
  assert.deepEqual(
    groups.map((group) => group.key),
    ['rock', 'classical'],
  );
  assert.equal(groups[0].count, 2);
  // 无效 or 不存在的覆盖被忽略
  assert.equal(enriched.find((track) => track.id === '2').isOverride, false);
});

test('分组排序：数量多的在前，待归类固定在最后', () => {
  const tracks = [
    { id: '1', genres: [], tags: [], name: 'unknown' },
    { id: '2', genres: ['古典'], tags: [], name: 'classical' },
    { id: '3', genres: ['流行-华语流行'], tags: [], name: 'pop1' },
    { id: '4', genres: ['流行-华语流行'], tags: [], name: 'pop2' },
  ];
  const { groups } = classifyLibrary(tracks, 'genre');
  assert.deepEqual(
    groups.map((group) => group.key),
    ['pop_cn', 'classical', 'uncategorized'],
  );
});

test('分类方案定义完整，供前端渲染', () => {
  const schemes = getSchemesPayload();
  assert.deepEqual(
    schemes.map((scheme) => scheme.id),
    ['genre', 'mood'],
  );
  for (const scheme of schemes) {
    const keys = scheme.categories.map((category) => category.key);
    assert.equal(new Set(keys).size, keys.length, '分类 key 不应重复');
    assert.ok(keys.includes('uncategorized'));
    assert.equal(scheme.categories.length, SCHEME_DEFINITIONS[scheme.id].categories.length);
  }
});
