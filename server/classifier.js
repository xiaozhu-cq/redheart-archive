/**
 * 红心归档 · 分类器
 * 所有分类权重、曲风映射都收在这里，纯函数、无网络依赖，方便测试与调整。
 */

export const SCHEME_DEFINITIONS = {
  genre: {
    id: 'genre',
    label: '按曲风',
    shortLabel: '曲风',
    description: '把相似的声音放在一起：华语、欧美、摇滚、说唱、爵士……',
    categories: [
      {
        key: 'pop_cn',
        label: '华语流行',
        color: '#C74632',
        description: '那些一开口就会跟唱的华语旋律',
      },
      {
        key: 'pop_west',
        label: '欧美流行',
        color: '#D5833B',
        description: '从 Billboard 到卧室流行',
      },
      {
        key: 'pop_jp',
        label: '日系流行',
        color: '#C15C7A',
        description: '日剧、动画与 J-pop 的明亮切面',
      },
      {
        key: 'pop_kr',
        label: '韩流',
        color: '#8A5B9E',
        description: 'K-pop 舞台与韩系旋律',
      },
      {
        key: 'pop_yue',
        label: '粤语流行',
        color: '#A4553F',
        description: '港乐黄金年代与新城',
      },
      {
        key: 'pop_general',
        label: '流行精选',
        color: '#C99A4A',
        description: '跨语种、跨年代的流行合集',
      },
      {
        key: 'rock',
        label: '摇滚',
        color: '#6B4B3E',
        description: '吉他、鼓点，还有不肯低头的劲儿',
      },
      {
        key: 'folk',
        label: '民谣 / 乡村',
        color: '#728158',
        description: '木吉他、故事与远方的风',
      },
      {
        key: 'hiphop',
        label: '说唱',
        color: '#4A4744',
        description: 'Flow、押韵与城市节奏',
      },
      {
        key: 'electronic',
        label: '电子',
        color: '#51768C',
        description: '合成器、节拍与夜色',
      },
      {
        key: 'rnb',
        label: 'R&B / 灵魂',
        color: '#8F5D7E',
        description: '丝滑转音与松弛律动',
      },
      {
        key: 'jazz',
        label: '爵士 / 蓝调',
        color: '#9B7A3E',
        description: '即兴、烟嗓与摇摆',
      },
      {
        key: 'classical',
        label: '古典',
        color: '#3F5D48',
        description: '交响、奏鸣曲与时间沉淀',
      },
      {
        key: 'easy',
        label: '轻音乐',
        color: '#6E948D',
        description: '纯音乐、钢琴与一口深呼吸',
      },
      {
        key: 'acg',
        label: '二次元',
        color: '#D06486',
        description: '动画、游戏与歌声合成',
      },
      {
        key: 'metal',
        label: '金属',
        color: '#4B5563',
        description: '失真、双踩与重型能量',
      },
      {
        key: 'ost',
        label: '原声带',
        color: '#7D6553',
        description: '影视、综艺与动画里的名场面',
      },
      {
        key: 'guofeng',
        label: '国风',
        color: '#9B3B3B',
        description: '戏腔、民乐与东方叙事',
      },
      {
        key: 'other',
        label: '其他',
        color: '#8A8177',
        description: '还没被精准归类的曲风',
      },
      {
        key: 'uncategorized',
        label: '待归类',
        color: '#A39A8E',
        description: '缺少曲风信息，等你来定',
      },
    ],
  },
  mood: {
    id: 'mood',
    label: '按心情场景',
    shortLabel: '心情',
    description: '不按流派，按此刻的状态：治愈、燃、深夜、在路上……',
    categories: [
      {
        key: 'heal',
        label: '温柔治愈',
        color: '#6E948D',
        description: '放松、平静、被轻轻接住的时刻',
      },
      {
        key: 'joy',
        label: '快乐元气',
        color: '#D5833B',
        description: '明亮、有活力、心情往上走',
      },
      {
        key: 'romance',
        label: '心动浪漫',
        color: '#C35D78',
        description: '浪漫、甜蜜、关于喜欢的人',
      },
      {
        key: 'late_night',
        label: '深夜情绪',
        color: '#5C5A7A',
        description: '思念、孤独、伤感与苦情',
      },
      {
        key: 'hype',
        label: '燃系能量',
        color: '#C74632',
        description: '热血、运动，把音量再开大一点',
      },
      {
        key: 'night',
        label: '微醺夜晚',
        color: '#8A5B4A',
        description: '酒吧、夜店、派对与微醺',
      },
      {
        key: 'road',
        label: '公路旅行',
        color: '#51768C',
        description: '在路上、车窗与不断后退的风景',
      },
      {
        key: 'focus',
        label: '专注时刻',
        color: '#3F5D48',
        description: '学习、工作，进入自己的状态',
      },
      {
        key: 'retro',
        label: '青春怀旧',
        color: '#9B7A3E',
        description: '校园、童年与旧时光',
      },
      {
        key: 'uncategorized',
        label: '待归类',
        color: '#A39A8E',
        description: '没有足够的心情标签，等你来定',
      },
    ],
  },
};

export const SCHEME_IDS = Object.keys(SCHEME_DEFINITIONS);

const GENRE_REGION_RULES = [
  { key: 'pop_cn', markers: ['华语'] },
  { key: 'pop_yue', markers: ['粤语'] },
  { key: 'pop_west', markers: ['欧美'] },
  { key: 'pop_jp', markers: ['日本', '日系'] },
  { key: 'pop_kr', markers: ['kpop', 'k-pop', '韩语', '韩国', '韩流'] },
];

const GENRE_PREFIX_RULES = [
  { key: 'acg', prefixes: ['二次元', '动漫'] },
  { key: 'guofeng', prefixes: ['国风', '古风'] },
  { key: 'metal', prefixes: ['金属'] },
  { key: 'rock', prefixes: ['朋克', '摇滚'] },
  { key: 'folk', prefixes: ['民谣', '乡村'] },
  { key: 'hiphop', prefixes: ['嘻哈说唱', '嘻哈', '说唱', 'rap'] },
  { key: 'electronic', prefixes: ['电子', '舞曲', '电音'] },
  { key: 'rnb', prefixes: ['r&b', 'rnb', '灵魂乐', '放克'] },
  { key: 'jazz', prefixes: ['爵士', '布鲁斯', '蓝调'] },
  { key: 'classical', prefixes: ['古典'] },
  { key: 'easy', prefixes: ['轻音乐', '纯音乐', '纯演奏音乐'] },
];

function normaliseGenre(genre) {
  return String(genre || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normaliseGenreKey(genre) {
  return normaliseGenre(genre).toLowerCase().replace(/[－—–]/g, '-');
}

function startsWithAny(value, prefixes) {
  return prefixes.some((prefix) => value === prefix || value.startsWith(prefix) || value.startsWith(`${prefix}-`));
}

/**
 * 把单条曲风标签映射为歌单分类。
 * 「原声带」是弱标签：若同一首歌还有更具体的曲风（如日本流行、轻音乐、国风），
 * 以更具体的曲风为准；只有纯 OST 才进入原声带。
 */
function mapOneGenre(genre) {
  const g = normaliseGenreKey(genre);
  if (!g) return null;

  for (const rule of GENRE_PREFIX_RULES) {
    if (startsWithAny(g, rule.prefixes)) return rule.key;
  }

  if (g === '流行' || g.startsWith('流行-')) {
    for (const region of GENRE_REGION_RULES) {
      if (region.markers.some((marker) => g.includes(marker))) return region.key;
    }
    return 'pop_general';
  }

  if (startsWithAny(g, ['原声带', '影视原声', 'ost'])) return 'ost';
  return 'other';
}

/**
 * 曲风分类：按歌曲原始曲风标签顺序，取第一个「具体曲风」；
 * 跳过泛化的原声带 / 其他，除非没有更具体的标签。
 * 这样「稻香（华语流行 + 流行说唱）」会进入华语流行，
 * 「Lemon（电视剧原声 + 日本流行）」会进入日系流行。
 */
export function classifyGenre(genres) {
  const raw = Array.isArray(genres) ? genres.map(normaliseGenre).filter(Boolean) : [];
  if (raw.length === 0) {
    return { categoryKey: 'uncategorized', reason: '暂无曲风标签', basis: 'none' };
  }

  const mapped = raw.map(mapOneGenre);
  const specific = mapped.find((key) => key && key !== 'ost' && key !== 'other');
  const categoryKey =
    specific ||
    mapped.find((key) => key === 'ost') ||
    mapped.find((key) => key === 'other') ||
    'other';

  return {
    categoryKey,
    reason: `曲风 · ${raw.join(' / ')}`,
    basis: 'genre',
  };
}

/**
 * 心情标签权重。多个标签命中时累加，取最高分。
 * 场景类标签（校园、学习、运动、旅行等）权重更高，避免被泛化的「放松/活力」淹没。
 */
const MOOD_WEIGHTS = {
  heal: {
    治愈: 3.5,
    治愈系: 3.5,
    放松: 2.0,
    轻松: 2.0,
    舒缓: 2.2,
    平静: 2.2,
    安静: 2.0,
    助眠: 3.0,
    咖啡厅: 1.5,
    咖啡馆: 1.5,
    散步: 1.0,
  },
  joy: {
    欢快: 3.0,
    轻快: 2.8,
    活力: 2.5,
    开心: 3.0,
    快乐: 3.0,
    自信: 1.8,
    阳光: 2.2,
    元气: 2.8,
    家务: 1.0,
  },
  romance: {
    浪漫: 3.0,
    甜蜜: 2.5,
    婚礼: 5.0,
    恋爱: 3.0,
    心动: 3.0,
    约会: 2.5,
    告白: 3.0,
  },
  late_night: {
    悲伤: 1.5,
    伤感: 1.8,
    苦情: 3.0,
    抑郁: 3.0,
    孤独: 2.5,
    思念: 2.2,
    失恋: 3.0,
    心碎: 3.0,
    遗憾: 2.5,
    emo: 3.0,
    难过: 2.0,
    深夜: 2.5,
  },
  hype: {
    热血励志: 3.5,
    热血: 3.2,
    励志: 3.0,
    燃: 3.2,
    举铁: 3.5,
    健身: 3.2,
    极限运动: 3.5,
    有氧: 2.5,
    运动: 3.0,
    跑步: 3.0,
    舞蹈: 2.5,
    足球: 3.0,
    动感: 2.5,
  },
  night: {
    酒吧: 2.0,
    夜店: 3.2,
    俱乐部: 3.0,
    狂欢: 2.2,
    派对: 2.8,
    ktv: 1.2,
    舞会: 2.5,
    微醺: 3.0,
    蹦迪: 3.0,
  },
  road: {
    旅游: 3.0,
    旅行: 3.0,
    驾车: 3.5,
    自驾: 3.5,
    兜风: 3.2,
    通勤: 2.0,
    散步: 1.2,
    公路: 3.2,
    在路上: 3.0,
  },
  focus: {
    学习: 3.0,
    工作: 3.0,
    专注: 3.2,
    自习: 3.5,
    办公: 2.8,
    写作业: 3.5,
  },
  retro: {
    校园: 6.0,
    复古感: 4.0,
    复古: 3.5,
    怀旧: 4.0,
    青春: 3.0,
    回忆: 2.5,
    童年: 3.0,
    学生时代: 4.0,
  },
};

const MOOD_TIE_ORDER = [
  'late_night',
  'hype',
  'night',
  'romance',
  'retro',
  'road',
  'focus',
  'heal',
  'joy',
];

const MOOD_GENRE_FALLBACK = {
  rock: 'hype',
  metal: 'hype',
  hiphop: 'hype',
  electronic: 'hype',
  folk: 'heal',
  jazz: 'heal',
  classical: 'heal',
  easy: 'heal',
  rnb: 'romance',
  pop_cn: 'joy',
  pop_west: 'joy',
  pop_jp: 'joy',
  pop_kr: 'joy',
  pop_yue: 'joy',
  pop_general: 'joy',
  acg: 'joy',
  guofeng: 'uncategorized',
  ost: 'uncategorized',
  other: 'uncategorized',
  uncategorized: 'uncategorized',
};

function scoreMood(tags) {
  const scores = {};
  const contributions = {};
  for (const rawTag of tags) {
    const tag = String(rawTag || '').trim().toLowerCase();
    if (!tag) continue;
    for (const ruleKey of MOOD_TIE_ORDER) {
      const weights = MOOD_WEIGHTS[ruleKey];
      const weight = weights?.[tag] ?? weights?.[rawTag];
      if (!weight) continue;
      scores[ruleKey] = (scores[ruleKey] || 0) + weight;
      if (!contributions[ruleKey]) contributions[ruleKey] = [];
      contributions[ruleKey].push(rawTag);
    }
  }
  let bestKey = null;
  let bestScore = 0;
  for (const ruleKey of MOOD_TIE_ORDER) {
    const score = scores[ruleKey] || 0;
    if (score > bestScore + 1e-9) {
      bestScore = score;
      bestKey = ruleKey;
    }
  }
  return { bestKey, bestScore, contributions, scores };
}

export function classifyMood(tags, genres = []) {
  const raw = Array.isArray(tags) ? tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
  if (raw.length > 0) {
    const { bestKey, contributions } = scoreMood(raw);
    if (bestKey) {
      const matched = contributions[bestKey] || [];
      const rest = raw.filter((tag) => !matched.includes(tag));
      const displayTags = [...matched, ...rest].slice(0, 4);
      return {
        categoryKey: bestKey,
        reason: `标签 · ${displayTags.join(' / ')}`,
        basis: 'mood',
      };
    }
  }

  const genreResult = classifyGenre(genres);
  const fallbackKey = MOOD_GENRE_FALLBACK[genreResult.categoryKey] || 'uncategorized';
  if (fallbackKey !== 'uncategorized') {
    const label = categoryLabel('genre', genreResult.categoryKey);
    return {
      categoryKey: fallbackKey,
      reason: `按曲风推测 · ${label}`,
      basis: 'fallback',
    };
  }

  return {
    categoryKey: 'uncategorized',
    reason: raw.length > 0 ? '标签暂未匹配到心情分类' : '暂无心情标签',
    basis: 'none',
  };
}

export function categoryLabel(scheme, key) {
  const def = SCHEME_DEFINITIONS[scheme];
  return def?.categories.find((c) => c.key === key)?.label || '待归类';
}

export function getSchemeDefinition(scheme) {
  return SCHEME_DEFINITIONS[scheme] || SCHEME_DEFINITIONS.genre;
}

export function getSchemesPayload() {
  return Object.values(SCHEME_DEFINITIONS).map((scheme) => ({
    id: scheme.id,
    label: scheme.label,
    shortLabel: scheme.shortLabel,
    description: scheme.description,
    categories: scheme.categories,
  }));
}

export function classifyTrack(track, scheme) {
  if (scheme === 'mood') return classifyMood(track.tags, track.genres);
  return classifyGenre(track.genres);
}

const GROUP_ORDER = new Map(
  Object.values(SCHEME_DEFINITIONS).map((scheme) => [
    scheme.id,
    new Map(scheme.categories.map((category, index) => [category.key, index])),
  ]),
);

/**
 * 对整库分类并返回分组。
 * overrides: { [trackId]: categoryKey }
 */
export function classifyLibrary(tracks, scheme, overrides = {}) {
  const def = getSchemeDefinition(scheme);
  const categoryMap = new Map(def.categories.map((category) => [category.key, category]));
  const enriched = [];
  const groupCounts = new Map();

  for (const track of tracks) {
    const auto = classifyTrack(track, scheme);
    const overrideKey = overrides?.[String(track.id)];
    const hasOverride = Boolean(overrideKey && categoryMap.has(overrideKey));
    const finalKey = hasOverride ? overrideKey : auto.categoryKey;
    const category = categoryMap.get(finalKey) || categoryMap.get('uncategorized');

    const item = {
      ...track,
      categoryKey: category.key,
      categoryLabel: category.label,
      categoryColor: category.color,
      reason: hasOverride ? '手动调整' : auto.reason,
      basis: hasOverride ? 'manual' : auto.basis,
      isOverride: hasOverride,
      autoCategoryKey: auto.categoryKey,
      autoCategoryLabel: categoryLabel(scheme, auto.categoryKey),
      autoReason: auto.reason,
    };
    enriched.push(item);
    groupCounts.set(category.key, (groupCounts.get(category.key) || 0) + 1);
  }

  const orderMap = GROUP_ORDER.get(scheme) || new Map();
  const groups = def.categories
    .filter((category) => (groupCounts.get(category.key) || 0) > 0)
    .map((category) => ({
      ...category,
      count: groupCounts.get(category.key) || 0,
    }))
    .sort((a, b) => {
      if (a.key === 'uncategorized' && b.key !== 'uncategorized') return 1;
      if (b.key === 'uncategorized' && a.key !== 'uncategorized') return -1;
      if (b.count !== a.count) return b.count - a.count;
      return (orderMap.get(a.key) ?? 999) - (orderMap.get(b.key) ?? 999);
    });

  return { tracks: enriched, groups };
}

export default {
  SCHEME_DEFINITIONS,
  SCHEME_IDS,
  classifyGenre,
  classifyMood,
  classifyTrack,
  classifyLibrary,
  getSchemeDefinition,
  getSchemesPayload,
  categoryLabel,
};
