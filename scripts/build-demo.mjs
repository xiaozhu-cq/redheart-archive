/**
 * 生成演示数据：只包含公开的歌曲元数据与网易云音乐百科公开标签，不含音频。
 * 运行：npm run demo:build
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DEMO_TRACKS_FILE } from '../server/config.js';
import { getWikiMeta, normalizeSong } from '../server/netease.js';
import { mapLimit, normalizeCover } from '../server/util.js';
import { classifyLibrary } from '../server/classifier.js';

const require = createRequire(import.meta.url);
const ncm = require('NeteaseCloudMusicApi');

// 每一行都是经过挑选的演示曲目：兼顾曲风与心情分布。
const CURATED_IDS = [
  // 华语流行 / 民谣 / 国风 / 港乐
  186016, // 晴天 - 周杰伦
  66842, // 十年 - 陈奕迅
  233931, // 泡沫 - G.E.M.邓紫棋
  516823132, // 大鱼 - 周深
  569200213, // 消愁 - 毛不易
  1293886117, // 年少有为 - 李荣浩
  108914, // 江南 - 林俊杰
  454828887, // 遇见 - 孙燕姿
  513360721, // 云烟成雨 - 房东的猫
  26598946, // 山丘 - 李宗盛
  1847408145, // 月亮代表我的心 - 邓丽君
  537854958, // 小幸运 - 田馥甄
  418603077, // 告白气球 - 周杰伦
  1952285469, // 小情歌 - 苏打绿
  97357, // 那些年 - 胡夏
  254574, // 后来 - 刘若英
  1901371647, // 孤勇者 - 陈奕迅
  185811, // 青花瓷 - 周杰伦
  185709, // 稻香 - 周杰伦
  185701, // 兰亭序 - 周杰伦
  1454730043, // 赤伶 - 李玉刚
  1472862669, // 沧海一声笑 - GAI周延
  1895377452, // 同桌的你 - 老狼
  109530, // 童年 - 罗大佑
  436514312, // 成都 - 赵雷
  28815250, // 平凡之路 - 朴树
  30431366, // 奇妙能力歌 - 陈粒
  167971, // 旅行 - 许巍
  27646198, // 董小姐 - 宋冬野
  28977819, // 去大理 - 郝云
  27448352, // Take Me Home, Country Roads - John Denver
  381825, // 公路之歌 - 痛仰
  381821, // 再见杰克 - 痛仰
  347230, // 海阔天空 - Beyond
  386175, // 倔强 - 五月天
  386844, // 杀死那个石家庄人 - 万能青年旅店
  168091, // 蓝莲花 - 许巍
  65766, // 富士山下 - 陈奕迅
  487192079, // 红日 - 李克勤
  // 摇滚 / 金属
  1868553, // Bohemian Rhapsody - Queen
  3986017, // Viva La Vida - Coldplay
  17177324, // Yellow - Coldplay
  26289183, // Hotel California - Eagles
  429465986, // Blitzkrieg Bop - Ramones
  1368754688, // 爱人错过 - 告五人
  1313303916, // In the End - Linkin Park
  16686599, // Numb - Linkin Park
  1696823, // Nothing Else Matters - Metallica
  // 说唱 / R&B / 电子
  5052317, // Lose Yourself - Eminem
  1357785909, // 野狼disco - 宝石Gem
  1931568153, // See You Again - Wiz Khalifa / Charlie Puth
  2004562490, // Kill Bill - SZA
  28403111, // 特别的人 - 方大同
  16435051, // Rolling in the Deep - Adele
  441612583, // City of Stars - Ryan Gosling / Emma Stone
  29771146, // The Nights - Avicii
  36990266, // Faded - Alan Walker
  // 欧美流行
  29572501, // Blank Space - Taylor Swift
  451703096, // Shape of You - Ed Sheeran
  25657276, // Just the Way You Are - Bruno Mars
  1406633327, // Blinding Lights - The Weeknd
  2411634, // A Thousand Years - Christina Perri
  460043703, // Perfect - Ed Sheeran
  1355147933, // bad guy - Billie Eilish
  1433934518, // Levitating - Dua Lipa
  2617944302, // Die With A Smile - Lady Gaga / Bruno Mars
  // 日系 / 韩流
  536622304, // Lemon - 米津玄師
  1409311773, // 夜に駆ける - YOASOBI
  22786083, // First Love - 宇多田ヒカル
  443242, // Summer - 久石譲
  28191836, // Merry Christmas Mr. Lawrence - 坂本龍一
  22829932, // River Flows in You - Yiruma
  2028319492, // Dynamite - BTS
  1357116203, // Kill This Love - BLACKPINK
  2155478102, // Supernova - aespa
  2758025627, // Ditto - NewJeans
  26178632, // Good Day - IU
  2637558926, // APT. - ROSÉ / Bruno Mars
  // 二次元 / 爵士 / 古典 / 原声带
  411907897, // 极乐净土 - GARNiDELiA
  461011, // 恋爱循环 - 花澤香菜
  22091746, // Take Five - Dave Brubeck
  21154041, // What A Wonderful World - Louis Armstrong
  22489132, // Don't Know Why - Norah Jones
  406346451, // Symphony No. 40 - Mozart
  1482916319, // 巴赫G弦上的咏叹调
  478507889, // 卡农（经典钢琴版）- dylanf
  139774, // The truth that you leave - Pianoboy高至豪
  2055757947, // Lofi Hip Hop
  1620506, // He's a Pirate - Klaus Badelt
  29734857, // Cornfield Chase - Hans Zimmer
];

async function main() {
  console.log(`正在读取 ${CURATED_IDS.length} 首演示曲目元数据…`);
  const detail = await ncm.song_detail({
    ids: CURATED_IDS.join(','),
    cookie: {},
    timeout: 30000,
  });
  const songs = detail.body?.songs || [];
  const byId = new Map(songs.map((song) => [String(song.id), song]));
  const missing = CURATED_IDS.filter((id) => !byId.has(String(id)));

  console.log('正在读取歌曲百科标签…');
  const tracks = await mapLimit(CURATED_IDS, 6, async (id) => {
    const raw = byId.get(String(id));
    if (!raw) return null;
    const base = normalizeSong(raw);
    let meta = { ok: false, genres: [], tags: [] };
    try {
      meta = await getWikiMeta(id);
    } catch (error) {
      console.warn(`  歌曲 ${id} 百科读取失败：${error.message}`);
    }
    return {
      ...base,
      cover: normalizeCover(base.cover, 0),
      genres: meta.genres,
      tags: meta.tags,
      wikiOk: Boolean(meta.ok),
    };
  });

  const finalTracks = tracks.filter(Boolean);
  const output = {
    generatedAt: new Date().toISOString(),
    source: '网易云音乐公开歌曲信息与音乐百科标签（演示数据，不含音频）',
    count: finalTracks.length,
    tracks: finalTracks,
  };
  fs.writeFileSync(DEMO_TRACKS_FILE, JSON.stringify(output, null, 2));
  console.log(`已写入 ${DEMO_TRACKS_FILE}`);

  const noWiki = finalTracks.filter((t) => !t.genres.length && !t.tags.length);
  console.log(`曲目 ${finalTracks.length} 首；缺失元数据 ${missing.length} 首；无百科标签 ${noWiki.length} 首`);
  if (missing.length) console.log('缺失 ID：', missing.join(', '));
  if (noWiki.length) console.log('无标签：', noWiki.map((t) => `${t.name}/${t.artist}`).join('；'));

  for (const scheme of ['genre', 'mood']) {
    const lib = classifyLibrary(finalTracks, scheme);
    console.log(`\n[${scheme}]`);
    for (const group of lib.groups) {
      console.log(`  ${group.label.padEnd(12, '　')} ${String(group.count).padStart(3)} 首`);
    }
    const outliers = lib.tracks.filter((t) => t.basis === 'none' || t.basis === 'fallback');
    if (outliers.length) {
      console.log('  兜底/待归类：', outliers.map((t) => `${t.name}→${t.categoryLabel}(${t.basis})`).join('；'));
    }
  }
}

main().catch((error) => {
  console.error('生成演示数据失败：', error);
  process.exit(1);
});
