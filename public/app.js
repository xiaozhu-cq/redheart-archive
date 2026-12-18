import { icon, logoMark } from './icons.js';

/* ==========================================================================
   红心归档 · 前端应用
   ========================================================================== */

const STORAGE_DEMO = 'heartArchiveDemo';
const PAGE_SIZE = 80;
const DEMO_COUNT = 90;
const DEMO_GENRE_CHIPS = ['华语流行', '摇滚', '日系流行', '国风', '深夜情绪', '微醺夜晚', '公路旅行', '二次元', '爵士', '原声带'];

const appRoot = document.getElementById('app');
const overlayRoot = document.getElementById('overlay-root');
const toastRoot = document.getElementById('toast-root');

const state = {
  screen: 'boot',
  session: null,
  demo: false,
  qr: { status: 'idle', key: null, qrimg: '', qrurl: '', message: '', failures: 0, timer: null, seq: 0, expiresIn: 300 },
  analysis: null,
  scheme: 'genre',
  selectedCategory: 'all',
  search: '',
  visibleCount: PAGE_SIZE,
  includedKeys: [],
  menu: null,
  modal: null, // 'cookie' | 'plan' | 'result'
  cookieValue: '',
  cookieLoading: false,
  cookieError: '',
  plan: null,
  planLoading: false,
  planError: null,
  planSeq: 0,
  planDebounce: null,
  applyLoading: false,
  applyError: null,
  applyStartedAt: null,
  applyTimer: null,
  result: null,
  scan: null,
  movingTrackId: null,
  schemeSwitching: false,
  needsRefresh: false,
  toastTimer: null,
};

/* ------------------------------- 基础工具 ------------------------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function withImageSize(url, size) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  let value = raw.startsWith('//') ? `https:${raw}` : raw.replace(/^http:\/\//, 'https://');
  if (!size) return value;
  const clean = value.replace(/([?&])param=\d+y\d+/g, '$1').replace(/[?&]$/, '');
  return `${clean}${clean.includes('?') ? '&' : '?'}param=${size}y${size}`;
}

function coverHtml(url, size = 120, eager = false) {
  const src = withImageSize(url, size);
  return `<span class="cover"><span class="cover-fallback" aria-hidden="true">♪</span>${
    src
      ? `<img src="${esc(src)}" alt="" ${eager ? '' : 'loading="lazy" '}decoding="async" referrerpolicy="no-referrer" />`
      : ''
  }</span>`;
}

function avatarHtml(user) {
  const name = user?.nickname || '网易云用户';
  const initial = Array.from(name)[0] || '♥';
  const src = withImageSize(user?.avatarUrl || '', 96);
  return `<span class="avatar"><span class="avatar-fallback" aria-hidden="true">${esc(initial)}</span>${
    src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" />` : ''
  }</span>`;
}

function relativeTime(iso) {
  if (!iso) return '';
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const diff = Date.now() - time;
  if (diff < 45 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)} 小时前`;
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.round(diff / 86400000)} 天前`;
  const d = new Date(time);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function brandMarkup({ showEn = true } = {}) {
  return `<button type="button" class="brand" data-action="brand-home" aria-label="红心归档首页">
    <span class="brand-mark">${logoMark()}</span>
    <span class="brand-text">
      <span class="brand-name">红心归档</span>
      ${showEn ? '<span class="brand-en">Heart Archive</span>' : ''}
    </span>
  </button>`;
}

function setTitle(text) {
  document.title = text ? `${text} · 红心归档` : '红心归档 · 把喜欢放回它该在的地方';
}

function isAuthError(error) {
  return error?.code === 'AUTH_EXPIRED' || error?.code === 'AUTH_REQUIRED' || error?.status === 401;
}

async function api(path, { method = 'GET', body, demo = false, allow404 = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (demo) headers['X-Demo-Mode'] = '1';
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    const error = new Error('无法连接到本地服务，请确认红心归档仍在运行');
    error.code = 'NETWORK_ERROR';
    throw error;
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.status === 404 && allow404) return null;
  if (!response.ok) {
    const error = new Error(data?.error?.message || `请求失败（${response.status}）`);
    error.code = data?.error?.code || `HTTP_${response.status}`;
    error.status = response.status;
    throw error;
  }
  return data;
}

/* ------------------------------- Toast ------------------------------- */

function showToast(message, type = 'info', duration = 3200) {
  if (state.toastTimer) clearTimeout(state.toastTimer);
  const iconName = type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info';
  toastRoot.innerHTML = `<div class="toast ${type === 'error' ? 'is-error' : type === 'success' ? 'is-success' : ''}" role="status">${icon(iconName)}<span>${esc(message)}</span></div>`;
  state.toastTimer = setTimeout(() => {
    toastRoot.innerHTML = '';
    state.toastTimer = null;
  }, duration);
}

function clearToast() {
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = null;
  toastRoot.innerHTML = '';
}

/* ------------------------------- 分类选择记忆 ------------------------------- */

function selectionStorageKey(scheme) {
  const uid = state.demo ? 'demo' : state.analysis?.source?.uid || state.session?.user?.uid || 'local';
  return `heartArchive:excluded:${uid}:${scheme}`;
}

function loadExcluded(scheme) {
  try {
    const raw = localStorage.getItem(selectionStorageKey(scheme));
    if (raw === null) return new Set(['uncategorized']);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set(['uncategorized']);
    return new Set(parsed.map(String));
  } catch {
    return new Set(['uncategorized']);
  }
}

function saveExcluded(scheme, includedKeys) {
  try {
    const available = (state.analysis?.groups || []).map((group) => group.key);
    const included = new Set(includedKeys);
    const excluded = available.filter((key) => !included.has(key));
    localStorage.setItem(selectionStorageKey(scheme), JSON.stringify(excluded));
  } catch {
    /* 忽略隐私模式下的 localStorage 错误 */
  }
}

function computeIncludedKeys() {
  if (!state.analysis) return [];
  const excluded = loadExcluded(state.scheme);
  return state.analysis.groups.map((group) => group.key).filter((key) => !excluded.has(key));
}

/* ------------------------------- 当前分类信息 ------------------------------- */

function currentSchemeDef() {
  return (
    state.analysis?.schemes?.find((scheme) => scheme.id === state.scheme) ||
    state.analysis?.schemes?.[0] ||
    { id: state.scheme, label: '按曲风', shortLabel: '曲风', description: '', categories: [] }
  );
}

function currentGroup(key) {
  return state.analysis?.groups?.find((group) => group.key === key) || null;
}

function trackCountByKey() {
  const map = new Map();
  for (const group of state.analysis?.groups || []) map.set(group.key, group.count);
  return map;
}

function filteredTracks() {
  if (!state.analysis) return [];
  let list = state.analysis.tracks;
  if (state.selectedCategory !== 'all') {
    list = list.filter((track) => track.categoryKey === state.selectedCategory);
  }
  const query = state.search.trim().toLowerCase();
  if (query) {
    const terms = query.split(/\s+/).filter(Boolean);
    list = list.filter((track) => {
      const haystack = [
        track.name,
        track.artist,
        track.album,
        track.categoryLabel,
        (track.genres || []).join(' '),
        (track.tags || []).join(' '),
        track.reason,
      ]
        .join(' ')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }
  return list;
}

/* ------------------------------- 全局初始化与事件 ------------------------------- */

function bindEvents() {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('input', handleInput);
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;
      const cover = target.closest('.cover');
      if (cover) cover.classList.add('is-fallback');
      const avatar = target.closest('.avatar');
      if (avatar) avatar.classList.add('is-fallback');
    },
    true,
  );
  window.addEventListener('scroll', () => {
    if (state.menu) closeCategoryMenu();
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (state.menu) closeCategoryMenu();
  });
  window.addEventListener('beforeunload', (event) => {
    if (state.applyLoading) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function handleDocumentClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  // 点击遮罩关闭弹窗
  const backdrop = target.closest('.modal-backdrop');
  if (backdrop && (target === backdrop || target === overlayRoot)) {
    if (state.modal === 'cookie') closeCookieModal();
    else if (state.modal === 'plan') closePlanModal();
    else if (state.modal === 'result') closeResultModal();
    return;
  }

  const actionEl = target.closest('[data-action]');
  if (actionEl) {
    const action = actionEl.dataset.action;
    if (
      state.menu &&
      !target.closest('#cat-menu') &&
      action !== 'open-cat-menu' &&
      action !== 'move-track' &&
      action !== 'reset-track-category'
    ) {
      closeCategoryMenu();
    }
    handleAction(action, actionEl, event);
    return;
  }

  if (state.menu && !target.closest('#cat-menu')) {
    closeCategoryMenu();
  }
}

function handleKeydown(event) {
  if (event.key !== 'Escape') return;
  if (state.menu) {
    closeCategoryMenu();
    return;
  }
  if (!state.modal) return;
  if (state.modal === 'cookie') closeCookieModal();
  else if (state.modal === 'plan' && !state.applyLoading) closePlanModal();
  else if (state.modal === 'result') closeResultModal();
}

function handleInput(event) {
  if (event.target?.id === 'track-search') {
    state.search = event.target.value;
    state.visibleCount = PAGE_SIZE;
    if (state.search.trim() && state.analysis && state.selectedCategory !== 'all') {
      // 搜索是全局的：从当前分类切回全部，避免「明明有歌却搜不到」。
      state.selectedCategory = 'all';
      const rail = document.getElementById('category-rail');
      if (rail) rail.innerHTML = renderCategoryRailInner();
      updateTrackToolbarTitle();
      setTitle('我的归档');
    }
    const clear = document.getElementById('search-clear');
    if (clear) clear.hidden = !state.search;
    updateTrackListArea();
  } else if (event.target?.id === 'cookie-input') {
    state.cookieValue = event.target.value;
  }
}

async function handleSubmit(event) {
  if (event.target?.id !== 'cookie-form') return;
  event.preventDefault();
  await submitCookie();
}

async function handleAction(action, el, event) {
  switch (action) {
    case 'brand-home':
      if (state.screen === 'dashboard') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (state.screen === 'landing') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      break;
    case 'focus-qr':
      focusQr();
      break;
    case 'start-demo':
      startDemo();
      break;
    case 'refresh-qr':
      startQrFlow();
      break;
    case 'open-cookie':
      openCookieModal();
      break;
    case 'close-cookie':
      closeCookieModal();
      break;
    case 'filter-category':
      selectCategory(el.dataset.key || 'all');
      break;
    case 'switch-scheme':
      switchScheme(el.dataset.scheme);
      break;
    case 'clear-search':
      clearSearch();
      break;
    case 'load-more':
      state.visibleCount += PAGE_SIZE;
      updateTrackListArea();
      break;
    case 'open-cat-menu':
      openCategoryMenu(el.dataset.id, el);
      break;
    case 'move-track':
      moveTrackTo(el.dataset.id, el.dataset.key, false);
      break;
    case 'reset-track-category':
      moveTrackTo(el.dataset.id, null, true);
      break;
    case 'open-plan':
      openPlanModal();
      break;
    case 'close-plan':
      closePlanModal();
      break;
    case 'toggle-plan-key':
      togglePlanKey(el.dataset.key);
      break;
    case 'retry-plan':
      retryPlanPreview();
      break;
    case 'confirm-apply':
      confirmApply();
      break;
    case 'close-result':
      closeResultModal();
      break;
    case 'result-relogin':
      handleResultRelogin();
      break;
    case 'result-replan':
      handleResultReplan();
      break;
    case 'restart-demo':
      restartDemo();
      break;
    case 'rescan':
      beginScan({ demo: false });
      break;
    case 'reset-demo':
      restartDemo();
      break;
    case 'exit-demo':
      exitDemo();
      break;
    case 'logout':
      logout();
      break;
    case 'cancel-scan':
      cancelScan();
      break;
    case 'retry-scan':
      beginScan({ demo: Boolean(state.scan?.demo || state.demo) });
      break;
    case 'scan-relogin':
      handleScanRelogin();
      break;
    default:
      break;
  }
}

/* ==========================================================================
   落地页 + 扫码登录
   ========================================================================== */

function renderLanding() {
  state.screen = 'landing';
  setTitle('把喜欢放回它该在的地方');
  const ticker = [...DEMO_GENRE_CHIPS]
    .map((label) => `<span class="ticker-item">${esc(label)}</span>`)
    .join('');

  appRoot.innerHTML = `
    <div class="landing-page">
      <header class="landing-header">
        ${brandMarkup()}
        <div class="header-nav">
          <span class="local-pill"><span class="dot"></span>仅在本机运行</span>
          <a class="nav-link" href="#how">怎么用</a>
        </div>
      </header>

      <main>
        <section class="hero">
          <div class="hero-copy">
            <div class="eyebrow hero-kicker"><span class="eyebrow-mark"></span>NETEASE CLOUD MUSIC · 红心整理计划</div>
            <h1 class="hero-title">红心太多，<br /><em>喜欢需要秩序。</em></h1>
            <p class="hero-lede">
              把散落在「我喜欢的音乐」里的几百上千首歌，按曲风或此刻的心情，自动归档成一组清爽的歌单。
              不删红心，不碰密码，写入之前每一步都由你确认。
            </p>
            <div class="hero-actions">
              <button type="button" class="btn btn-primary btn-lg" data-action="focus-qr">
                扫码整理我的红心 ${icon('arrowRight')}
              </button>
              <button type="button" class="btn btn-ghost btn-lg" data-action="start-demo">
                先看演示 <span class="demo-hint">${DEMO_COUNT} 首样本</span>
              </button>
            </div>
            <ul class="trust-list">
              <li>${icon('lock')}不保存账号密码</li>
              <li>${icon('heart')}红心原样保留</li>
              <li>${icon('shield')}写入前逐项确认</li>
            </ul>
          </div>

          <section class="hero-visual" aria-label="连接网易云音乐">
            <div class="vinyl-stage">
              <div class="record" aria-hidden="true">
                <div class="record-label">
                  ${icon('heart', 'record-label-heart')}
                  <span class="record-label-name">红心归档</span>
                  <span class="record-label-en">Heart Archive</span>
                  <span class="record-label-side">SIDE A · 33⅓ RPM</span>
                </div>
                <span class="record-hole"></span>
              </div>
              <span class="floating-tag tag-1"><span class="dot"></span>治愈</span>
              <span class="floating-tag tag-2"><span class="dot"></span>摇滚</span>
              <span class="floating-tag tag-3"><span class="dot"></span>深夜情绪</span>
              <span class="floating-tag tag-4"><span class="dot"></span>公路旅行</span>
              <div class="hero-sticker">
                红心不删，<br />只是各归其位。<span class="hand-heart">♥</span>
                <small>HEART ARCHIVE · NOTE 01</small>
              </div>
              <div class="qr-card" id="qr-card"></div>
            </div>
          </section>
        </section>

        <div class="hero-ticker" aria-hidden="true">
          <div class="ticker-track">
            <div class="ticker-group">${ticker}</div>
            <div class="ticker-group">${ticker}</div>
          </div>
        </div>

        <section class="how-section" id="how">
          <div class="section-head">
            <div>
              <div class="eyebrow"><span class="eyebrow-mark"></span>HOW IT WORKS</div>
              <h2 class="section-title">三步，把喜欢<em>安放好。</em></h2>
            </div>
            <p class="section-aside">
              这不是一键清空红心，而是给你的喜欢建一座小小的档案馆。所有写入都发生在你看清清单、按下确认之后。
            </p>
          </div>
          <div class="how-grid">
            <article class="how-card">
              <span class="how-num">01 / CONNECT</span>
              <div class="how-icon">${icon('headphones')}</div>
              <h3>连上红心</h3>
              <p>扫码读取「我喜欢的音乐」。不碰账号密码，不取消任何红心，也不会删除你已有的歌单。</p>
            </article>
            <article class="how-card">
              <span class="how-num">02 / UNDERSTAND</span>
              <div class="how-icon">${icon('wand')}</div>
              <h3>读懂每首歌</h3>
              <p>参考网易云音乐百科的曲风与心情标签，为每首歌找到合适的位置；没有标签的歌会单独放进「待归类」。</p>
            </article>
            <article class="how-card">
              <span class="how-num">03 / ARCHIVE</span>
              <div class="how-icon">${icon('playlist')}</div>
              <h3>预览后归档</h3>
              <p>先看清单：哪些新建、哪些沿用、哪些移动。你可以改归类、排除分类，确认后才写入「红心归档｜…」歌单。</p>
            </article>
          </div>
          <div class="how-note">
            ${icon('info')}
            1000 首红心首次整理约 1–2 分钟；歌曲标签会缓存在本机，之后的重新扫描会快很多。
          </div>
        </section>
      </main>

      <footer class="landing-footer">
        <span class="footer-brand">${icon('heart')} 红心归档 · Heart Archive</span>
        <span>仅在本机运行 · 不保存账号密码 · 非网易云音乐官方产品</span>
        <span>歌曲信息与标签来自网易云音乐公开接口，仅用于个人整理。</span>
      </footer>
    </div>
  `;

  updateQrCard();
}

function qrCardInner() {
  const qr = state.qr || { status: 'loading' };
  const status = qr.status || 'loading';
  const qrimg = qr.qrimg || '';
  let frameClass = 'qr-frame';
  if (status === 'waiting') frameClass += ' is-waiting';
  if (status === 'scanned') frameClass += ' is-scanned';

  let overlay = '';
  if (status === 'loading' || (!qrimg && status !== 'expired' && status !== 'error')) {
    overlay = `<div class="qr-frame-overlay"><span class="spinner"></span><span>正在生成二维码…</span></div>`;
  } else if (status === 'expired') {
    overlay = `<div class="qr-frame-overlay">${icon('refresh')}<strong>二维码过期了</strong><span>点击下方按钮刷新一张</span></div>`;
  } else if (status === 'error') {
    overlay = `<div class="qr-frame-overlay">${icon('alert')}<strong>二维码没生成出来</strong><span>${esc(qr.message || '请稍后重试')}</span></div>`;
  } else if (status === 'success') {
    overlay = `<div class="qr-frame-overlay">${icon('check')}<strong>登录成功</strong><span>正在准备你的红心…</span></div>`;
  } else if (status === 'scanned') {
    overlay = `<div class="qr-frame-overlay">${icon('heart')}<strong>已扫码</strong><span>请在手机上点「确认登录」</span></div>`;
  }

  let statusText;
  let rowClass = 'qr-status-row';
  if (status === 'waiting') statusText = '等待扫码 · 用网易云音乐 App 扫一扫';
  else if (status === 'scanned') {
    statusText = '已扫码 · 请在手机上确认登录';
    rowClass += ' is-scanned';
  } else if (status === 'loading' || status === 'idle') statusText = '正在生成二维码…';
  else if (status === 'expired') {
    statusText = '二维码已过期，请刷新';
    rowClass += ' is-error';
  } else if (status === 'error') {
    statusText = qr.message || '二维码生成失败，请刷新重试';
    rowClass += ' is-error';
  } else if (status === 'success') statusText = '登录成功，正在准备你的红心…';
  else statusText = qr.message || '';

  let liveClass = 'qr-live-dot';
  if (status === 'loading' || status === 'idle') liveClass += ' is-scanning';
  if (status === 'scanned') liveClass += ' is-scanning';
  if (status === 'error' || status === 'expired') liveClass += ' is-error';

  const canRefresh = status !== 'loading' && status !== 'idle';
  const imageHtml = qrimg
    ? `<img class="qr-image" src="${esc(qrimg)}" alt="网易云音乐登录二维码" />`
    : `<div class="qr-image skeleton" aria-hidden="true"></div>`;

  return `
    <div class="qr-card-top">
      <span class="qr-card-kicker"><span class="${liveClass}"></span>CONNECT · 连接网易云</span>
    </div>
    <h2 class="qr-title">用网易云音乐扫一扫</h2>
    <p class="qr-sub">授权后只读取你的红心与歌单，用来生成归档清单。</p>
    <div class="${frameClass}">
      ${imageHtml}
      <span class="qr-scanline" aria-hidden="true"></span>
      ${overlay}
    </div>
    <div class="${rowClass}">
      <span class="status-dot" aria-hidden="true"></span>
      <span>${esc(statusText)}</span>
    </div>
    <p class="qr-hint">打开网易云音乐 → 右上角「扫一扫」→ 确认登录<br />登录凭据只保存在本机，不会上传到任何第三方。</p>
    <div class="qr-actions">
      <button type="button" class="btn-text" data-action="refresh-qr" ${canRefresh ? '' : 'disabled'}>${icon('refresh')}刷新二维码</button>
      <button type="button" class="btn-text" data-action="open-cookie">${icon('key')}使用 Cookie 连接</button>
    </div>
  `;
}

function updateQrCard() {
  const card = document.getElementById('qr-card');
  if (!card) return;
  card.innerHTML = qrCardInner();
}

function stopQrPolling() {
  if (state.qr?.timer) {
    clearTimeout(state.qr.timer);
    state.qr.timer = null;
  }
  if (state.qr) state.qr.seq = (state.qr.seq || 0) + 1;
}

async function startQrFlow() {
  stopQrPolling();
  const seq = (state.qr?.seq || 0) + 1;
  state.qr = { status: 'loading', key: null, qrimg: '', qrurl: '', message: '', failures: 0, timer: null, seq, expiresIn: 300 };
  updateQrCard();
  try {
    const data = await api('/api/auth/qr', { method: 'POST', demo: false });
    if (state.screen !== 'landing' || state.qr.seq !== seq) return;
    state.qr = {
      ...state.qr,
      status: 'waiting',
      key: data.key,
      qrimg: data.qrimg,
      qrurl: data.qrurl,
      message: '等待扫码',
      expiresIn: data.expiresIn || 300,
    };
    updateQrCard();
    scheduleQrPoll(1200, seq);
  } catch (error) {
    if (state.screen !== 'landing' || state.qr.seq !== seq) return;
    state.qr = { ...state.qr, status: 'error', message: error.message || '二维码生成失败，请刷新重试' };
    updateQrCard();
  }
}

function scheduleQrPoll(delay, seq) {
  if (state.screen !== 'landing' || state.qr?.seq !== seq || !state.qr.key) return;
  if (state.qr.timer) clearTimeout(state.qr.timer);
  state.qr.timer = setTimeout(() => pollQr(seq), delay);
}

async function pollQr(seq) {
  if (state.screen !== 'landing' || state.qr?.seq !== seq || !state.qr.key) return;
  let res;
  try {
    res = await api(`/api/auth/qr/${encodeURIComponent(state.qr.key)}`, { demo: false });
  } catch (error) {
    if (state.screen !== 'landing' || state.qr?.seq !== seq) return;
    state.qr.failures = (state.qr.failures || 0) + 1;
    if (state.qr.failures >= 8) {
      state.qr.status = 'error';
      state.qr.message = '连接中断，请刷新二维码重试';
      updateQrCard();
      return;
    }
    scheduleQrPoll(2200, seq);
    return;
  }
  if (state.screen !== 'landing' || state.qr?.seq !== seq) return;

  if (res.code === 803 && res.loggedIn) {
    handleQrSuccess(res);
    return;
  }
  if (res.code === 800) {
    state.qr.status = 'expired';
    state.qr.message = res.message || '二维码已过期，请刷新';
    state.qr.timer = null;
    updateQrCard();
    return;
  }
  if (res.code === 802) {
    state.qr.failures = 0;
    if (state.qr.status !== 'scanned') {
      state.qr.status = 'scanned';
      state.qr.message = res.message || '已扫码，请在手机上确认登录';
      updateQrCard();
    }
    scheduleQrPoll(1500, seq);
    return;
  }
  if (res.code === 801) {
    state.qr.failures = 0;
    if (state.qr.status !== 'waiting') {
      state.qr.status = 'waiting';
      state.qr.message = res.message || '等待扫码';
      updateQrCard();
    }
    scheduleQrPoll(1900, seq);
    return;
  }
  // 可重试的中间状态（如 502 网络波动）
  state.qr.failures = (state.qr.failures || 0) + 1;
  if (state.qr.failures >= 6) {
    state.qr.status = 'error';
    state.qr.message = res.message || '登录确认超时，请刷新二维码';
    updateQrCard();
    return;
  }
  scheduleQrPoll(1800, seq);
}

async function handleQrSuccess(res) {
  stopQrPolling();
  state.qr = { ...state.qr, status: 'success', message: '授权登录成功' };
  if (state.screen === 'landing') updateQrCard();
  await sleep(720);
  if (state.screen !== 'landing') return;
  state.modal = null;
  state.cookieLoading = false;
  state.cookieError = '';
  closeOverlay();
  state.session = { user: res.user };
  state.demo = false;
  state.analysis = null;
  try {
    sessionStorage.removeItem(STORAGE_DEMO);
  } catch {
    /* ignore */
  }
  await enterAfterAuth();
}

function focusQr() {
  const card = document.getElementById('qr-card');
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (state.qr?.status === 'expired' || state.qr?.status === 'error') {
    startQrFlow();
  }
}

/* ------------------------------- Cookie 登录弹窗 ------------------------------- */

function openCookieModal() {
  state.modal = 'cookie';
  state.cookieValue = '';
  state.cookieError = '';
  state.cookieLoading = false;
  lockBody();
  renderOverlay();
  focusModal('#cookie-input');
}

function closeCookieModal() {
  if (state.cookieLoading) return;
  state.modal = null;
  state.cookieError = '';
  state.cookieValue = '';
  closeOverlay();
}

async function submitCookie() {
  if (state.cookieLoading) return;
  const raw = (state.cookieValue || '').trim();
  if (!raw) {
    state.cookieError = '请先粘贴 Cookie 内容。';
    renderOverlay();
    focusModal('#cookie-input');
    return;
  }
  state.cookieLoading = true;
  state.cookieError = '';
  renderOverlay();
  try {
    const res = await api('/api/auth/cookie', { method: 'POST', body: { cookie: raw } });
    state.cookieLoading = false;
    state.cookieError = '';
    state.cookieValue = '';
    state.modal = null;
    closeOverlay();
    stopQrPolling();
    state.session = { user: res.user };
    state.demo = false;
    state.analysis = null;
    try {
      sessionStorage.removeItem(STORAGE_DEMO);
    } catch {
      /* ignore */
    }
    showToast('连接成功，正在读取你的红心', 'success');
    await enterAfterAuth();
  } catch (error) {
    state.cookieLoading = false;
    state.cookieError = error.message || 'Cookie 验证失败，请重新获取';
    renderOverlay();
    focusModal('#cookie-input');
  }
}

/* ==========================================================================
   读取 / 扫描
   ========================================================================== */

function enterLanding({ message = '' } = {}) {
  stopQrPolling();
  stopScanPolling();
  closeCategoryMenu();
  state.modal = null;
  state.plan = null;
  state.result = null;
  state.analysis = null;
  state.demo = false;
  state.session = null;
  state.scheme = 'genre';
  state.selectedCategory = 'all';
  state.search = '';
  closeOverlay();
  renderLanding();
  window.scrollTo(0, 0);
  startQrFlow();
  if (message) showToast(message, 'error', 4600);
}

async function startDemo() {
  stopQrPolling();
  closeOverlay();
  closeCategoryMenu();
  state.modal = null;
  state.session = null;
  state.demo = true;
  state.analysis = null;
  state.scheme = 'genre';
  try {
    sessionStorage.setItem(STORAGE_DEMO, '1');
  } catch {
    /* ignore */
  }
  await beginScan({ demo: true });
}

async function restartDemo() {
  closeOverlay();
  state.modal = null;
  state.result = null;
  state.session = null;
  state.demo = true;
  state.analysis = null;
  state.scheme = 'genre';
  try {
    sessionStorage.setItem(STORAGE_DEMO, '1');
  } catch {
    /* ignore */
  }
  await beginScan({ demo: true });
}

function exitDemo() {
  try {
    sessionStorage.removeItem(STORAGE_DEMO);
  } catch {
    /* ignore */
  }
  stopQrPolling();
  stopScanPolling();
  closeOverlay();
  closeCategoryMenu();
  state.modal = null;
  state.result = null;
  state.plan = null;
  state.demo = false;
  state.analysis = null;
  state.session = null;
  state.screen = 'landing';
  renderLanding();
  window.scrollTo(0, 0);
  startQrFlow();
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST', demo: false });
  } catch {
    /* 本地清理优先 */
  }
  try {
    sessionStorage.removeItem(STORAGE_DEMO);
  } catch {
    /* ignore */
  }
  enterLanding();
  showToast('已退出登录', 'success');
}

async function enterAfterAuth() {
  stopQrPolling();
  stopScanPolling();
  closeOverlay();
  closeCategoryMenu();
  state.modal = null;
  state.result = null;
  let latest = null;
  try {
    latest = await api('/api/analysis/latest', { demo: false, allow404: true });
  } catch (error) {
    if (isAuthError(error)) {
      handleAuthExpired();
      return;
    }
  }
  if (latest) {
    enterDashboard(latest);
    return;
  }
  await beginScan({ demo: false });
}

function enterDashboard(payload) {
  stopQrPolling();
  stopScanPolling();
  closeOverlay();
  closeCategoryMenu();
  state.modal = null;
  state.result = null;
  state.screen = 'dashboard';
  state.demo = Boolean(payload.demo);
  if (state.demo) state.session = null;
  applyPayload(payload);
  renderDashboard();
  window.scrollTo(0, 0);
}

function applyPayload(payload, { preserveView = false } = {}) {
  state.analysis = payload;
  state.scheme = payload.scheme || 'genre';
  state.needsRefresh = false;
  if (!preserveView) {
    state.selectedCategory = 'all';
    state.search = '';
    state.visibleCount = PAGE_SIZE;
  } else {
    if (state.selectedCategory !== 'all' && !payload.groups.some((group) => group.key === state.selectedCategory)) {
      state.selectedCategory = 'all';
    }
  }
  state.includedKeys = computeIncludedKeys();
  state.plan = null;
  state.planLoading = false;
  state.planError = null;
  state.applyLoading = false;
  state.applyError = null;
}

/* ------------------------------- 扫描任务 ------------------------------- */

function stopScanPolling() {
  if (state.scan?.timer) {
    clearTimeout(state.scan.timer);
    state.scan.timer = null;
  }
  if (state.scan) state.scan.seq = (state.scan.seq || 0) + 1;
}

async function beginScan({ demo }) {
  stopQrPolling();
  stopScanPolling();
  closeOverlay();
  closeCategoryMenu();
  state.modal = null;
  state.result = null;
  state.screen = 'scan';
  state.demo = Boolean(demo);
  const seq = Date.now() + Math.floor(Math.random() * 1000);
  state.scan = { jobId: null, job: null, error: null, demo: Boolean(demo), seq, timer: null, pollFailures: 0, recentSig: null };
  renderScanScreen();
  window.scrollTo(0, 0);

  try {
    const job = await api('/api/analysis', {
      method: 'POST',
      demo: Boolean(demo),
      body: demo ? { demo: true } : {},
    });
    if (state.screen !== 'scan' || state.scan?.seq !== seq) return;
    state.scan.jobId = job.id;
    state.scan.job = job;
    updateScanUI(job);
    if (job.status === 'done') {
      await finishScan();
      return;
    }
    if (job.status === 'error') {
      applyScanError(job.error || { message: '扫描失败，请重试' });
      return;
    }
    scheduleScanPoll(seq, 450);
  } catch (error) {
    if (state.screen !== 'scan' || state.scan?.seq !== seq) return;
    applyScanError({ code: error.code, message: error.message || '启动扫描失败，请重试' });
  }
}

function scheduleScanPoll(seq, delay = 500) {
  if (state.screen !== 'scan' || state.scan?.seq !== seq) return;
  if (state.scan.timer) clearTimeout(state.scan.timer);
  state.scan.timer = setTimeout(() => pollScan(seq), delay);
}

async function pollScan(seq) {
  if (state.screen !== 'scan' || state.scan?.seq !== seq || !state.scan.jobId) return;
  let job;
  try {
    job = await api(`/api/analysis/job/${encodeURIComponent(state.scan.jobId)}`, { demo: state.scan.demo });
  } catch (error) {
    if (state.screen !== 'scan' || state.scan?.seq !== seq) return;
    if (isAuthError(error)) {
      applyScanError({ code: 'AUTH_EXPIRED', message: '登录已失效，请重新扫码登录' });
      return;
    }
    state.scan.pollFailures = (state.scan.pollFailures || 0) + 1;
    if (state.scan.pollFailures >= 8) {
      applyScanError({ code: error.code, message: error.message || '与本地服务的连接中断，请重试' });
    } else {
      scheduleScanPoll(seq, 1100);
    }
    return;
  }
  if (state.screen !== 'scan' || state.scan?.seq !== seq) return;
  state.scan.pollFailures = 0;
  state.scan.job = job;
  updateScanUI(job);
  if (job.status === 'done') {
    await finishScan();
    return;
  }
  if (job.status === 'error') {
    applyScanError(job.error || { message: '扫描失败，请重试' });
    return;
  }
  scheduleScanPoll(seq, 480);
}

async function finishScan() {
  const scan = state.scan;
  if (!scan) return;
  stopScanPolling();
  stopScanPolling(); // 清理 seq，防止重复回调
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const latest = await api('/api/analysis/latest', { demo: scan.demo, allow404: true });
      if (!latest) {
        if (attempt === 0) {
          await sleep(280);
          continue;
        }
        throw new Error('分析已完成，但还没有拿到结果，请重新扫描');
      }
      enterDashboard(latest);
      return;
    } catch (error) {
      if (isAuthError(error)) {
        applyScanError({ code: 'AUTH_EXPIRED', message: '登录已失效，请重新扫码登录' });
        return;
      }
      if (attempt === 0) {
        await sleep(280);
        continue;
      }
      applyScanError({ code: error.code, message: error.message || '读取分析结果失败，请重试' });
    }
  }
}

function applyScanError(error) {
  stopScanPolling();
  if (!state.scan) state.scan = { seq: 0, demo: state.demo };
  state.scan.error = {
    code: error?.code || 'SCAN_FAILED',
    message: error?.message || '扫描失败，请稍后重试',
  };
  if (error?.code === 'AUTH_EXPIRED' || error?.code === 'AUTH_REQUIRED') state.session = null;
  renderScanScreen();
  window.scrollTo(0, 0);
}

function cancelScan() {
  const demo = Boolean(state.scan?.demo || state.demo);
  stopScanPolling();
  if (demo) {
    exitDemo();
    return;
  }
  if (state.analysis) {
    state.screen = 'dashboard';
    renderDashboard({ preserveScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  enterLanding();
}

function handleScanRelogin() {
  state.session = null;
  state.demo = false;
  state.analysis = null;
  try {
    sessionStorage.removeItem(STORAGE_DEMO);
  } catch {
    /* ignore */
  }
  enterLanding({ message: '请重新扫码登录' });
}

function scanStageIndex(stage) {
  if (stage === 'library') return 0;
  if (stage === 'wiki') return 1;
  if (stage === 'finalize') return 2;
  if (stage === 'done') return 3;
  return 0;
}

function renderScanSteps(job) {
  const stage = job?.stage || 'library';
  const current = scanStageIndex(stage);
  const steps = [
    ['01', '读取红心', '我喜欢的音乐'],
    ['02', '解读标签', '曲风 · 心情'],
    ['03', '生成方案', '归类与清单'],
  ];
  return steps
    .map(([num, label, note], index) => {
      const done = stage === 'done' || index < current;
      const active = !done && index === current;
      const cls = done ? 'is-done' : active ? 'is-active' : '';
      const stateIcon = done
        ? icon('check')
        : active
          ? '<span class="dot-loader"></span>'
          : '';
      return `<div class="scan-step ${cls}">
        <span class="scan-step-num">${num}</span>
        <span class="scan-step-label">${label}</span>
        <span class="scan-step-note">${note}</span>
        <span class="scan-step-state">${stateIcon}</span>
      </div>`;
    })
    .join('');
}

function renderScanRecents(job) {
  const recent = Array.isArray(job?.recent) ? job.recent.slice(0, 4) : [];
  if (!recent.length) {
    return Array.from({ length: 4 })
      .map(
        () => `<div class="scan-skeleton-row">
          <div class="sk-cover skeleton"></div>
          <div class="sk-lines">
            <div class="sk-line skeleton"></div>
            <div class="sk-line short skeleton"></div>
          </div>
        </div>`,
      )
      .join('');
  }
  return recent
    .map((item) => {
      const chips = [...(item.tags || []), ...(item.genres || [])].slice(0, 2);
      return `<div class="scan-recent">
        ${coverHtml(item.cover, 96, true)}
        <div class="scan-recent-info">
          <div class="scan-recent-name">${esc(item.name)}</div>
          <div class="scan-recent-artist">${esc(item.artist || '')}</div>
        </div>
        <div class="scan-recent-tags">
          ${chips.map((chip) => `<span class="scan-recent-tag">${esc(chip)}</span>`).join('')}
        </div>
      </div>`;
    })
    .join('');
}

function scanDescription(job) {
  const stage = job?.stage || 'library';
  if (stage === 'library') return '先读取「我喜欢的音乐」，确认这次要整理的红心。';
  if (stage === 'wiki') return '正在逐首翻阅网易云音乐百科，理解每首歌的曲风与心情。';
  if (stage === 'finalize') return '歌已经读懂了，正在把它们放进合适的分类。';
  if (stage === 'done') return '整理完成，马上呈现你的归档方案。';
  return '正在准备扫描…';
}

function updateScanUI(job) {
  if (state.screen !== 'scan') return;
  const stage = job?.stage || 'library';
  const total = Number(job?.total || 0);
  const processed = Number(job?.processed || total);
  const closed = stage === 'done' || stage === 'finalize';
  const pct = closed ? 100 : total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  const desc = document.getElementById('scan-desc');
  if (desc) desc.textContent = scanDescription(job);
  const steps = document.getElementById('scan-steps');
  if (steps) steps.innerHTML = renderScanSteps(job);

  const label = document.getElementById('scan-progress-label');
  const pctEl = document.getElementById('scan-progress-pct');
  const fill = document.getElementById('scan-progress-fill');
  const meta = document.getElementById('scan-progress-meta');
  const tickerCount = document.getElementById('scan-ticker-count');

  if (fill) {
    fill.classList.toggle('is-indeterminate', stage === 'library' || total === 0);
    fill.style.width = stage === 'library' || total === 0 ? '' : `${Math.max(3, pct)}%`;
  }
  if (label) {
    if (stage === 'library' || total === 0) label.textContent = '正在读取红心歌单…';
    else if (stage === 'wiki') label.textContent = `已解读 ${processed} / ${total} 首`;
    else if (stage === 'finalize') label.textContent = '正在生成归档方案…';
    else if (stage === 'done') label.textContent = '整理完成';
    else label.textContent = '准备中…';
  }
  if (pctEl) pctEl.textContent = stage === 'library' || total === 0 ? '—' : `${pct}%`;
  if (meta) {
    const parts = [];
    if (job?.cached > 0) parts.push(`<span>缓存命中 ${job.cached} 首</span>`);
    if (job?.failed > 0) parts.push(`<span>跳过 ${job.failed} 首</span>`);
    if (stage === 'wiki' && total > 0) parts.push(`<span>读取中…</span>`);
    if (stage === 'done') parts.push(`<span>标签已缓存</span>`);
    meta.innerHTML = parts.join('');
  }
  if (tickerCount) tickerCount.textContent = total > 0 ? `${processed} / ${total}` : '准备中';

  const recent = Array.isArray(job?.recent) ? job.recent.slice(0, 4) : [];
  const sig = recent.map((item) => `${item.id}:${(item.tags || []).join(',')}:${(item.genres || []).join(',')}`).join('|');
  if (sig !== state.scan.recentSig) {
    state.scan.recentSig = sig;
    const list = document.getElementById('scan-recent-list');
    if (list) list.innerHTML = renderScanRecents(job);
  }
}

function renderScanScreen() {
  state.screen = 'scan';
  setTitle('正在整理你的红心');
  const scan = state.scan || {};
  const demo = Boolean(scan.demo || state.demo);
  const error = scan.error;

  if (error) {
    const auth = error.code === 'AUTH_EXPIRED' || error.code === 'AUTH_REQUIRED';
    appRoot.innerHTML = `<div class="scan-page">
      <header class="scan-header">
        ${brandMarkup()}
        <button type="button" class="header-btn" data-action="cancel-scan">${icon('x')}<span>取消并返回</span></button>
      </header>
      <main class="scan-main">
        <div class="scan-error">
          <div class="scan-error-icon">${icon(auth ? 'lock' : 'alert')}</div>
          <h2>${auth ? '登录已失效' : '扫描时出了点小状况'}</h2>
          <p>${esc(error.message || '请稍后重试')}${auth ? '。重新扫码后，已经整理过的歌单不会受影响。' : '。已读取的歌曲标签会保留缓存，重试会更快。'}</p>
          <div class="scan-error-actions">
            ${auth
              ? `<button type="button" class="btn btn-primary" data-action="scan-relogin">${icon('key')}重新扫码登录</button>`
              : `<button type="button" class="btn btn-primary" data-action="retry-scan">${icon('refresh')}重新扫描</button>`}
            <button type="button" class="btn btn-secondary" data-action="cancel-scan">${state.analysis && !demo ? '返回现有归档' : '返回首页'}</button>
          </div>
        </div>
      </main>
      <div class="scan-footnote">${icon('shield')} 仅在本机读取与处理 · 写入前会请你确认</div>
    </div>`;
    return;
  }

  appRoot.innerHTML = `<div class="scan-page">
    <header class="scan-header">
      ${brandMarkup()}
      <button type="button" class="header-btn" data-action="cancel-scan">${icon('x')}<span>取消并返回</span></button>
    </header>
    <main class="scan-main">
      <section class="scan-copy">
        <div class="eyebrow">
          <span class="eyebrow-mark"></span>
          ${demo ? 'DEMO MODE · 演示' : 'READING YOUR HEART · 正在整理'}
        </div>
        <h1 class="scan-title">正在读懂<br /><em>你的红心。</em></h1>
        <p class="scan-desc" id="scan-desc">${esc(scanDescription(scan.job))}</p>
        <div class="scan-steps" id="scan-steps">${renderScanSteps(scan.job)}</div>
        <div class="scan-progress">
          <div class="scan-progress-top">
            <span class="scan-progress-label" id="scan-progress-label">准备中…</span>
            <span class="scan-progress-pct" id="scan-progress-pct">—</span>
          </div>
          <div class="progress-track"><div class="progress-fill" id="scan-progress-fill"></div></div>
          <div class="scan-progress-meta" id="scan-progress-meta"></div>
        </div>
        <div class="scan-note">
          ${icon('shield')}
          <span>首次扫描会逐首读取网易云音乐百科的曲风与心情标签，结果会缓存在本机；下次会快很多。${demo ? '演示模式不会访问或写入你的账号。' : ''}</span>
        </div>
      </section>
      <section class="scan-visual" aria-label="正在解读的歌曲">
        <div class="scan-record" aria-hidden="true"></div>
        <div class="scan-ticker">
          <div class="scan-ticker-head">
            <span class="scan-ticker-title"><span class="live-dot"></span>刚刚读懂</span>
            <span class="scan-ticker-count" id="scan-ticker-count">${scan.job?.total ? `${scan.job.processed || 0} / ${scan.job.total}` : '准备中'}</span>
          </div>
          <div class="scan-recent-list" id="scan-recent-list">${renderScanRecents(scan.job)}</div>
        </div>
      </section>
    </main>
    <div class="scan-footnote">${icon('shield')} 仅在本机读取与处理 · 写入前会请你确认</div>
  </div>`;

  state.scan.recentSig = (scan.job?.recent || [])
    .slice(0, 4)
    .map((item) => `${item.id}:${(item.tags || []).join(',')}:${(item.genres || []).join(',')}`)
    .join('|');
  if (scan.job) updateScanUI(scan.job);
}

/* ==========================================================================
   归档面板
   ========================================================================== */

function renderAppHeader() {
  const isDemo = state.demo || state.analysis?.demo;
  const user = isDemo ? { nickname: '演示听众', avatarUrl: '' } : state.session?.user || { nickname: state.analysis?.source?.nickname || '网易云用户' };
  const centerChip = isDemo
    ? `<span class="header-chip is-demo">${icon('sparkles')}演示模式 · 不会写入账号</span>`
    : `<span class="header-chip">${icon('shield')}已连接网易云 · 仅本机</span>`;

  const actions = isDemo
    ? `<button type="button" class="header-btn is-outline header-archive-btn" data-action="open-plan" title="预览归档方案" aria-label="预览归档方案">${icon('playlist')}<span>归档</span></button>
       <button type="button" class="header-btn" data-action="reset-demo" title="重新开始演示">${icon('refresh')}<span>重置演示</span></button>
       <button type="button" class="header-btn is-outline" data-action="exit-demo">${icon('x')}<span>退出演示</span></button>`
    : `<button type="button" class="header-btn is-outline header-archive-btn" data-action="open-plan" title="预览归档方案" aria-label="预览归档方案">${icon('playlist')}<span>归档</span></button>
       <button type="button" class="header-btn is-outline" data-action="rescan">${icon('refresh')}<span>重新扫描</span></button>
       <span class="user-chip">${avatarHtml(user)}<span class="user-name">${esc(user.nickname || '网易云用户')}</span></span>
       <button type="button" class="icon-btn" data-action="logout" title="退出登录" aria-label="退出登录">${icon('logout')}</button>`;

  return `<header class="app-header">
    <div class="app-header-inner">
      ${brandMarkup({ showEn: false })}
      <div class="header-center">${centerChip}</div>
      <div class="header-actions">${actions}</div>
    </div>
  </header>`;
}

function renderDashHero() {
  const payload = state.analysis;
  const def = currentSchemeDef();
  const stats = payload.stats;
  const source = payload.source || {};
  const syncedTime = relativeTime(source.fetchedAt || payload.createdAt);
  const schemeLabel = def.label || '按曲风';
  let sub = `从「${esc(source.playlistName || '我喜欢的音乐')}」读取到 <strong>${stats.total}</strong> 首红心，按${esc(schemeLabel)}整理成 <strong>${stats.categoryCount}</strong> 个分类。`;
  if (stats.archivedCount > 0) sub += `已有 <strong>${stats.archivedCount}</strong> 首归档到歌单。`;
  else sub += '预览方案后，就可以把它们安放进歌单。';
  if (stats.uncategorized > 0) sub += `其中 <strong>${stats.uncategorized}</strong> 首待归类，可以在列表里手动安排。`;

  return `<section class="dash-hero">
    <div class="dash-heading">
      <div class="eyebrow dash-eyebrow"><span class="eyebrow-mark"></span>MY LIKED SONGS${syncedTime ? ` · 读取于 ${esc(syncedTime)}` : ''}</div>
      <h1 class="dash-title"><span class="title-line">把喜欢，</span><span class="title-line"><em>放回它该在的地方。</em></span></h1>
      <p class="dash-sub">${sub}</p>
    </div>
    <div class="dash-controls">
      <div class="scheme-switch" role="group" aria-label="分类方式">
        <button type="button" class="scheme-btn ${state.scheme === 'genre' ? 'is-active' : ''}" data-action="switch-scheme" data-scheme="genre" aria-pressed="${state.scheme === 'genre'}" ${state.schemeSwitching ? 'disabled' : ''}>${icon('disc')}按曲风</button>
        <button type="button" class="scheme-btn ${state.scheme === 'mood' ? 'is-active' : ''}" data-action="switch-scheme" data-scheme="mood" aria-pressed="${state.scheme === 'mood'}" ${state.schemeSwitching ? 'disabled' : ''}>${icon('sparkles')}按心情场景</button>
      </div>
      <p class="scheme-desc">${esc(def.description || '')}</p>
    </div>
  </section>`;
}

function renderStatStrip() {
  const stats = state.analysis.stats;
  return `<section class="stat-strip" aria-label="红心概况">
    <div class="stat-item">
      <span class="stat-value">${stats.total}</span><span class="stat-unit">首</span>
      <span class="stat-label">红心总数</span>
      <span class="stat-note">${state.demo ? '演示样本' : '我喜欢的音乐'}</span>
    </div>
    <div class="stat-item">
      <span class="stat-value">${stats.categoryCount}</span><span class="stat-unit">类</span>
      <span class="stat-label">归档分类</span>
      <span class="stat-note">${esc(currentSchemeDef().shortLabel || '曲风')}</span>
    </div>
    <div class="stat-item ${stats.uncategorized > 0 ? 'is-alert' : ''}">
      <span class="stat-value">${stats.uncategorized}</span><span class="stat-unit">首</span>
      <span class="stat-label">待归类</span>
      <span class="stat-note">${stats.uncategorized > 0 ? '可手动调整' : '全部已归类'}</span>
    </div>
    <div class="stat-item is-archived">
      <span class="stat-value">${stats.archivedCount}</span><span class="stat-unit">首</span>
      <span class="stat-label">已归档</span>
      <span class="stat-note">${stats.managedPlaylistCount} 个歌单</span>
    </div>
  </section>`;
}

function renderCategoryRailInner() {
  const payload = state.analysis;
  const groups = payload.groups;
  const selected = state.selectedCategory;
  const items = groups
    .map(
      (group) => `<button type="button" class="cat-btn ${selected === group.key ? 'is-active' : ''}" data-action="filter-category" data-key="${esc(group.key)}" style="--c:${esc(group.color)}" aria-pressed="${selected === group.key}">
        <span class="cat-dot"></span>
        <span class="cat-name">${esc(group.label)}</span>
        <span class="cat-count">${group.count}</span>
      </button>`,
    )
    .join('');

  return `<div class="rail-head">
      <span class="rail-title">归档分类</span>
      <span class="rail-count">${groups.length} 类 · ${payload.stats.total} 首</span>
    </div>
    <div class="cat-list">
      <button type="button" class="cat-btn is-all ${selected === 'all' ? 'is-active' : ''}" data-action="filter-category" data-key="all" aria-pressed="${selected === 'all'}">
        <span class="cat-dot"></span>
        <span class="cat-name">全部红心</span>
        <span class="cat-count">${payload.stats.total}</span>
      </button>
      ${items}
    </div>
    <div class="rail-foot">${icon('info')}点击歌曲右侧的分类标签，可随时手动改归类。</div>`;
}

function renderTrackToolbar() {
  const group = state.selectedCategory === 'all' ? null : currentGroup(state.selectedCategory);
  const title = group ? group.label : '全部红心';
  const dot = group ? `<span class="cat-dot" style="--c:${esc(group.color)}"></span>` : '';
  const description = group
    ? group.description || '这一类里的歌曲。'
    : '按红心歌单的原始顺序排列；点击右侧分类可调整。';

  return `<div class="track-toolbar">
    <div class="track-title">
      <h2>${dot}${esc(title)}</h2>
      <p>${esc(description)}</p>
    </div>
    <div class="track-tools">
      <div class="search-box">
        ${icon('search')}
        <input id="track-search" type="search" autocomplete="off" spellcheck="false" placeholder="搜索歌名、歌手、专辑或标签" value="${esc(state.search)}" aria-label="搜索歌曲" />
        <button type="button" class="search-clear" id="search-clear" data-action="clear-search" aria-label="清空搜索" ${state.search ? '' : 'hidden'}>${icon('x')}</button>
      </div>
    </div>
  </div>`;
}

function trackChips(track) {
  if (state.scheme === 'genre') {
    const genres = (track.genres || []).slice(0, 2);
    return genres.length ? genres : ['暂无标签'];
  }
  const tags = (track.tags || []).slice(0, 2);
  if (tags.length) return tags;
  if (track.basis === 'fallback') return ['按曲风推测'];
  return ['暂无标签'];
}

function renderTrackListContent() {
  const payload = state.analysis;
  if (!payload) return '';
  const filtered = filteredTracks();
  if (payload.tracks.length === 0) {
    return `<div class="track-empty">
      <div class="empty-icon">${icon('headphones')}</div>
      <h3 class="empty-title">红心歌单里还没有歌曲</h3>
      <p class="empty-text">去网易云音乐点亮几首红心，再回来重新扫描。也可能这个账号的「我喜欢的音乐」暂时是空的。</p>
      <div class="empty-actions">
        <button type="button" class="btn btn-primary btn-sm" data-action="rescan">${icon('refresh')}重新扫描</button>
      </div>
    </div>`;
  }

  const metaLine = `<div class="track-meta-row">
    <span>${state.search ? `找到 ${filtered.length} 首匹配歌曲` : `共 ${filtered.length} 首`}${filtered.length > state.visibleCount ? ` · 已显示前 ${state.visibleCount} 首` : ''}</span>
    <span class="legend">${icon('info')}点击分类标签可调整归属</span>
  </div>`;

  if (!filtered.length) {
    return `${metaLine}<div class="track-empty">
      <div class="empty-icon">${icon('search')}</div>
      <h3 class="empty-title">没有找到匹配的歌曲</h3>
      <p class="empty-text">试试换个关键词，或者清空搜索看看当前分类下的全部歌曲。</p>
      <div class="empty-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="clear-search">清空搜索</button>
      </div>
    </div>`;
  }

  const indexMap = new Map(payload.tracks.map((track, index) => [String(track.id), index + 1]));
  const visible = filtered.slice(0, state.visibleCount);
  const rows = visible
    .map((track) => {
      const id = String(track.id);
      const chips = trackChips(track).map((chip, index) => {
        const isMuted = chip === '暂无标签' || chip === '按曲风推测';
        return `<span class="tag ${isMuted ? 'is-muted' : ''}" title="${esc(chip)}">${esc(chip)}</span>`;
      });
      const overrideChip = track.isOverride
        ? `<span class="tag is-red" title="你手动调整过分类">手动调整</span>`
        : '';
      const albumPart = track.album ? `<span class="album-sep">·</span>${esc(track.album)}` : '';
      const number = String(indexMap.get(id) || 0).padStart(2, '0');
      return `<article class="track-row" data-id="${esc(id)}">
        <span class="track-index">${number}</span>
        ${coverHtml(track.cover, 96)}
        <div class="track-info">
          <div class="track-name" title="${esc(track.name)}">${esc(track.name)}</div>
          <div class="track-artist" title="${esc(track.artist)}${track.album ? ` · ${esc(track.album)}` : ''}">${esc(track.artist)}${albumPart}</div>
        </div>
        <div class="track-tags" title="${esc([...track.genres, ...track.tags].join(' / '))}">${overrideChip}${chips.join('')}</div>
        <button type="button" class="track-cat" data-action="open-cat-menu" data-id="${esc(id)}" aria-haspopup="menu" aria-expanded="false" style="--c:${esc(track.categoryColor)}" title="调整分类">
          <span class="cat-dot"></span>
          <span class="track-cat-label">${esc(track.categoryLabel)}</span>
          ${icon('chevronDown')}
        </button>
        <div class="track-status">
          ${track.archived
            ? `<span class="status-badge is-archived" title="已归档到网易云歌单">${icon('check')}已归档</span>`
            : `<span class="status-badge is-pending" title="尚未写入歌单"><span class="pending-ring"></span>待归档</span>`}
        </div>
      </article>`;
    })
    .join('');

  const remaining = filtered.length - visible.length;
  return `${metaLine}
    <div class="track-head">
      <span>#</span>
      <span></span>
      <span>歌曲 / 艺人</span>
      <span>标签</span>
      <span>归档分类</span>
      <span class="head-status">状态</span>
    </div>
    <div class="track-list" id="track-list">${rows}</div>
    ${remaining > 0 ? `<div class="load-more-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="load-more">${icon('chevronDown')}显示更多 · 还有 ${remaining} 首</button>
      <span class="load-more-text">已显示 ${visible.length} / ${filtered.length}</span>
    </div>` : ''}`;
}

function renderPlanRailInner() {
  const payload = state.analysis;
  const groups = payload.groups || [];
  const included = new Set(state.includedKeys || []);
  const selectedGroups = groups.filter((group) => included.has(group.key));
  const selectedSongs = selectedGroups.reduce((sum, group) => sum + group.count, 0);
  const uncategorized = groups.find((group) => group.key === 'uncategorized');
  const uncategorizedExcluded = Boolean(uncategorized && !included.has('uncategorized'));
  const stats = payload.stats;
  const isDemo = Boolean(payload.demo || state.demo);

  let selectionSub = '可在预览中调整要包含的分类。';
  if (!selectedGroups.length) selectionSub = groups.length ? '还没有选择分类，点击预览后可勾选。' : '红心歌单为空，暂时无法归档。';
  else if (uncategorizedExcluded) selectionSub = `「待归类」${uncategorized.count} 首暂不写入，可在预览中勾选。`;

  const managedItems = payload.managedPlaylists || [];
  const managedHtml = managedItems.length
    ? `<div class="managed-list">${managedItems
        .map((item) => {
          const inner = `<span class="cat-dot" style="--c:${esc(item.color)}"></span>
            <span class="managed-name">${esc(item.name)}</span>
            <span class="managed-count">${item.archivedCount}</span>
            ${isDemo ? '' : icon('arrowUpRight')}`;
          return isDemo
            ? `<div class="managed-item" title="演示歌单">${inner}</div>`
            : `<a class="managed-item" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" title="在网易云音乐打开">${inner}</a>`;
        })
        .join('')}</div>`
    : `<p class="managed-empty">当前分类方式还没有归档记录。第一次整理后，这里会列出对应歌单；切换到其他分类方式可以查看已归档的分类。</p>`;

  const managedFoot =
    managedItems.length > 0
      ? `<div class="managed-foot"><span>上次归档 ${esc(relativeTime(payload.lastAppliedAt))}</span><span>${stats.archivedCount} / ${stats.total} 首</span></div>`
      : '';

  return `<div class="plan-card">
      <div class="eyebrow"><span class="eyebrow-mark"></span>ARCHIVE LIST</div>
      <h2>准备归档</h2>
      <p class="plan-card-desc">按当前分类生成歌单。先预览、再确认；红心不会被动。</p>
      <div class="plan-selection">
        <div class="plan-selection-main"><span>已选分类</span><strong>${selectedGroups.length} 个</strong></div>
        <div class="plan-selection-main"><span>覆盖红心</span><strong>${selectedSongs} 首</strong></div>
        <div class="plan-selection-sub">${esc(selectionSub)}</div>
      </div>
      <button type="button" class="btn btn-primary" data-action="open-plan" ${stats.total === 0 ? 'disabled' : ''}>
        预览归档方案 ${icon('arrowRight')}
      </button>
      <ul class="safety-list">
        <li>${icon('shield')}红心与已有歌单都不会被删除</li>
        <li>${icon('lock')}只写入本工具管理的归档歌单</li>
        <li>${icon('list')}写入前展示将新增 / 移出的每一首</li>
      </ul>
    </div>

    <div class="side-card">
      <div class="side-head">
        <h3 class="side-title">已归档歌单</h3>
        <span class="side-count">${managedItems.length} PLAYLISTS</span>
      </div>
      ${managedHtml}
      ${managedFoot}
    </div>

    <div class="side-card tip-card">
      <div class="side-head">
        <h3 class="side-title">整理小贴士</h3>
        <span class="side-count">NOTES</span>
      </div>
      <ul class="tip-list">
        <li>再次扫描只会把新红心补进对应歌单；你手动移出的歌曲不会被自动加回。</li>
        <li>在列表里改动分类后，下次归档会把这首歌移到新歌单，并从旧歌单移出。</li>
      </ul>
    </div>`;
}

function renderDashFooter() {
  const isDemo = Boolean(state.analysis?.demo || state.demo);
  return `<footer class="dash-footer">
    <span>${icon('shield')} 仅在本机运行 · ${isDemo ? '演示模式不会写入网易云账号' : '登录凭据仅保存在本机'} · 非网易云音乐官方产品</span>
    <span>红心归档 · Heart Archive</span>
  </footer>`;
}

function renderDashboard({ preserveScroll = false, scrollToTop = false } = {}) {
  state.screen = 'dashboard';
  const previousScroll = window.scrollY;
  closeCategoryMenu();
  setTitle(state.selectedCategory === 'all' ? '我的归档' : `${currentGroup(state.selectedCategory)?.label || '我的归档'}`);
  appRoot.innerHTML = `<div class="dashboard-page">
    ${renderAppHeader()}
    <div class="dash-wrap">
      ${renderDashHero()}
      ${renderStatStrip()}
      <div class="workspace" id="workspace">
        <aside class="category-rail" id="category-rail" aria-label="归档分类">
          ${renderCategoryRailInner()}
        </aside>
        <section class="track-panel" id="track-panel" aria-label="歌曲列表">
          ${renderTrackToolbar()}
          <div id="track-list-wrap">${renderTrackListContent()}</div>
        </section>
        <aside class="plan-rail" id="plan-rail" aria-label="归档方案">
          ${renderPlanRailInner()}
        </aside>
      </div>
      ${renderDashFooter()}
    </div>
  </div>`;
  if (scrollToTop) window.scrollTo(0, 0);
  else if (preserveScroll) window.scrollTo(0, previousScroll);
}

function refreshPlanRail() {
  const el = document.getElementById('plan-rail');
  if (el) el.innerHTML = renderPlanRailInner();
}

function updateTrackListArea() {
  const wrap = document.getElementById('track-list-wrap');
  if (wrap) wrap.innerHTML = renderTrackListContent();
}

function updateTrackToolbarTitle() {
  const panel = document.getElementById('track-panel');
  if (!panel) return;
  const group = state.selectedCategory === 'all' ? null : currentGroup(state.selectedCategory);
  const h2 = panel.querySelector('.track-title h2');
  const p = panel.querySelector('.track-title p');
  if (h2) {
    h2.innerHTML = `${group ? `<span class="cat-dot" style="--c:${esc(group.color)}"></span>` : ''}${esc(group ? group.label : '全部红心')}`;
  }
  if (p) {
    p.textContent = group ? group.description || '这一类里的歌曲。' : '按红心歌单的原始顺序排列；点击右侧分类可调整。';
  }
}

function selectCategory(key) {
  if (!state.analysis) return;
  state.selectedCategory = key === 'all' ? 'all' : key;
  state.visibleCount = PAGE_SIZE;
  const previousScroll = window.scrollY;
  const panel = document.getElementById('track-panel');
  if (panel) {
    // 轻量刷新左侧与列表，保留搜索框焦点
    const rail = document.getElementById('category-rail');
    if (rail) rail.innerHTML = renderCategoryRailInner();
    updateTrackToolbarTitle();
    updateTrackListArea();
    setTitle(state.selectedCategory === 'all' ? '我的归档' : `${currentGroup(state.selectedCategory)?.label || '我的归档'}`);
    const listTop = panel.getBoundingClientRect().top + window.scrollY - 84;
    if (window.scrollY > listTop + 100) window.scrollTo({ top: listTop, behavior: 'smooth' });
    else window.scrollTo(0, previousScroll);
  } else {
    renderDashboard({ preserveScroll: true });
  }
}

function clearSearch() {
  state.search = '';
  state.visibleCount = PAGE_SIZE;
  const input = document.getElementById('track-search');
  if (input) {
    input.value = '';
    input.focus();
  }
  const clear = document.getElementById('search-clear');
  if (clear) clear.hidden = true;
  updateTrackListArea();
}

async function switchScheme(nextScheme) {
  if (!state.analysis || state.schemeSwitching || nextScheme === state.scheme) return;
  state.schemeSwitching = true;
  try {
    const payload = await api('/api/analysis/scheme', {
      method: 'POST',
      body: { scheme: nextScheme },
      demo: state.demo,
    });
    state.schemeSwitching = false;
    state.selectedCategory = 'all';
    state.search = '';
    state.visibleCount = PAGE_SIZE;
    applyPayload(payload);
    renderDashboard({ preserveScroll: true });
  } catch (error) {
    state.schemeSwitching = false;
    if (isAuthError(error)) {
      handleAuthExpired();
      return;
    }
    showToast(error.message || '切换分类方式失败，请重试', 'error');
  }
}

/* ------------------------------- 手动改分类 ------------------------------- */

function openCategoryMenu(trackId, buttonEl) {
  if (!state.analysis || state.modal) return;
  if (state.menu?.trackId === trackId) {
    closeCategoryMenu();
    return;
  }
  const track = state.analysis.tracks.find((item) => String(item.id) === String(trackId));
  if (!track) return;
  closeCategoryMenu();
  state.menu = { trackId: String(trackId), rect: buttonEl.getBoundingClientRect() };
  buttonEl.setAttribute('aria-expanded', 'true');
  renderCategoryMenu();
}

function closeCategoryMenu() {
  const menu = document.getElementById('cat-menu');
  if (menu) menu.remove();
  document.querySelectorAll('.track-cat[aria-expanded="true"]').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
  state.menu = null;
}

function renderCategoryMenu() {
  if (!state.menu || !state.analysis) return;
  const track = state.analysis.tracks.find((item) => String(item.id) === String(state.menu.trackId));
  if (!track) {
    closeCategoryMenu();
    return;
  }
  const counts = trackCountByKey();
  const items = (state.analysis.categories || [])
    .map((category) => {
      const current = category.key === track.categoryKey;
      return `<button type="button" class="cat-menu-item ${current ? 'is-current' : ''}" data-action="move-track" data-id="${esc(track.id)}" data-key="${esc(category.key)}" role="menuitemradio" aria-checked="${current}" style="--c:${esc(category.color)}">
        <span class="cat-dot"></span>
        <span class="menu-label">${esc(category.label)}</span>
        <span class="menu-count">${counts.get(category.key) || 0}</span>
        ${current ? icon('check') : ''}
      </button>`;
    })
    .join('');
  const reset = track.isOverride
    ? `<div class="cat-menu-sep"></div><button type="button" class="cat-menu-reset" data-action="reset-track-category" data-id="${esc(track.id)}">${icon('rotateCcw')}恢复自动归类（${esc(track.autoCategoryLabel)}）</button>`
    : '';

  const menu = document.createElement('div');
  menu.className = 'cat-menu';
  menu.id = 'cat-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', '移动到分类');
  menu.innerHTML = `<div class="cat-menu-head">移动到…</div>${items}${reset}`;
  overlayRoot.appendChild(menu);

  const rect = state.menu.rect;
  const menuRect = menu.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  let left = rect.right - menuRect.width;
  left = Math.min(Math.max(10, left), viewportW - menuRect.width - 10);
  let top = rect.bottom + 8;
  if (top + menuRect.height > viewportH - 10) {
    top = Math.max(10, rect.top - menuRect.height - 8);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

async function moveTrackTo(trackId, categoryKey, reset) {
  closeCategoryMenu();
  if (state.movingTrackId) return;
  if (!state.analysis) return;
  state.movingTrackId = String(trackId);
  try {
    const payload = await api('/api/analysis/move', {
      method: 'POST',
      body: reset ? { trackId: String(trackId), reset: true } : { trackId: String(trackId), categoryKey },
      demo: state.demo,
    });
    applyPayload(payload, { preserveView: true });
    renderDashboard({ preserveScroll: true });
    const track = payload.tracks.find((item) => String(item.id) === String(trackId));
    if (track) {
      showToast(reset ? `已恢复自动归类：${track.categoryLabel}` : `已移至「${track.categoryLabel}」`, 'success', 2200);
    }
  } catch (error) {
    if (isAuthError(error)) {
      handleAuthExpired();
      return;
    }
    showToast(error.message || '调整分类失败，请重试', 'error');
  } finally {
    state.movingTrackId = null;
  }
}

/* ------------------------------- 扫描/登录失效处理 ------------------------------- */

function handleAuthExpired(message) {
  stopScanPolling();
  stopQrPolling();
  closeOverlay();
  closeCategoryMenu();
  state.modal = null;
  state.result = null;
  state.plan = null;
  state.analysis = null;
  state.session = null;
  state.demo = false;
  state.screen = 'landing';
  try {
    sessionStorage.removeItem(STORAGE_DEMO);
  } catch {
    /* ignore */
  }
  renderLanding();
  window.scrollTo(0, 0);
  startQrFlow();
  showToast(message || '登录已失效，请重新扫码登录', 'error', 4600);
}

/* ==========================================================================
   归档方案预览 / 执行
   ========================================================================== */

function openPlanModal() {
  if (!state.analysis) return;
  closeCategoryMenu();
  state.modal = 'plan';
  state.plan = null;
  state.planHighlight = null;
  state.planError = null;
  state.planLoading = true;
  state.applyLoading = false;
  state.applyError = null;
  state.result = null;
  state.includedKeys = computeIncludedKeys();
  lockBody();
  renderOverlay();
  focusModal('.modal-close');
  schedulePlanPreview(0);
}

function closePlanModal() {
  if (state.applyLoading) return;
  clearTimeout(state.planDebounce);
  state.planDebounce = null;
  state.planSeq += 1;
  state.modal = null;
  state.plan = null;
  state.planError = null;
  state.planLoading = false;
  state.applyError = null;
  state.applyLoading = false;
  closeOverlay();
  refreshPlanRail();
}

function schedulePlanPreview(delay = 0) {
  if (state.modal !== 'plan') return;
  clearTimeout(state.planDebounce);
  const seq = ++state.planSeq;
  state.planLoading = true;
  state.planError = null;
  state.applyError = null;
  renderOverlay();
  state.planDebounce = setTimeout(async () => {
    if (state.modal !== 'plan' || seq !== state.planSeq) return;
    try {
      const plan = await api('/api/plan/preview', {
        method: 'POST',
        body: { scheme: state.scheme, includedKeys: state.includedKeys },
        demo: state.demo,
      });
      if (state.modal !== 'plan' || seq !== state.planSeq) return;
      state.plan = plan;
      state.includedKeys = plan.includedKeys || state.includedKeys;
      state.planLoading = false;
      state.planError = null;
      state.applyError = null;
      renderOverlay();
    } catch (error) {
      if (state.modal !== 'plan' || seq !== state.planSeq) return;
      state.planLoading = false;
      if (isAuthError(error)) {
        handleAuthExpired();
        return;
      }
      state.plan = null;
      state.planError = error.message || '生成方案失败，请重试';
      renderOverlay();
    }
  }, delay);
}

function togglePlanKey(key) {
  if (state.applyLoading) return;
  const available = (state.analysis?.groups || []).map((group) => group.key);
  if (!available.includes(key)) return;
  const set = new Set(state.includedKeys || []);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  state.includedKeys = available.filter((item) => set.has(item));
  saveExcluded(state.scheme, state.includedKeys);
  schedulePlanPreview(60);
}

function retryPlanPreview() {
  if (state.applyLoading) return;
  state.plan = null;
  state.planError = null;
  state.planLoading = true;
  state.includedKeys = computeIncludedKeys();
  renderOverlay();
  schedulePlanPreview(0);
}

async function confirmApply() {
  if (state.applyLoading || state.planLoading || !state.plan || !state.plan.planId) return;
  if (!state.plan.summary || state.plan.summary.pendingCount <= 0) return;
  state.applyLoading = true;
  state.applyError = null;
  startApplyTimer();
  renderOverlay();
  const planId = state.plan.planId;
  try {
    const result = await api('/api/plan/apply', {
      method: 'POST',
      body: { planId },
      demo: state.demo,
    });
    state.applyLoading = false;
    stopApplyTimer();
    state.plan = null;
    state.planError = null;
    state.planLoading = false;
    state.applyError = null;
    clearTimeout(state.planDebounce);
    state.planSeq += 1;
    if (result.authExpired && !state.demo) state.session = null;
    state.result = result;
    state.modal = 'result';

    let latest = null;
    try {
      latest = await api('/api/analysis/latest', { demo: state.demo, allow404: true });
    } catch {
      latest = null;
    }
    if (latest) {
      applyPayload(latest, { preserveView: true });
      renderDashboard({ preserveScroll: true });
    } else {
      state.needsRefresh = true;
      refreshPlanRail();
    }
    lockBody();
    renderOverlay();
    focusModal('.modal-close');
  } catch (error) {
    state.applyLoading = false;
    stopApplyTimer();
    if (isAuthError(error)) {
      handleAuthExpired();
      return;
    }
    state.plan = null;
    state.planLoading = false;
    state.planError = error.message || '方案执行失败，请重新获取方案后再试';
    state.applyError = state.planError;
    renderOverlay();
  }
}

function stopApplyTimer() {
  if (state.applyTimer) {
    clearInterval(state.applyTimer);
    state.applyTimer = null;
  }
  state.applyStartedAt = null;
}

function startApplyTimer() {
  stopApplyTimer();
  state.applyStartedAt = Date.now();
  const tick = () => {
    const el = document.getElementById('apply-elapsed');
    if (el && state.applyStartedAt) {
      el.textContent = `${Math.max(0, Math.round((Date.now() - state.applyStartedAt) / 1000))} 秒`;
    }
  };
  tick();
  state.applyTimer = setInterval(tick, 1000);
}

/* ------------------------------- 结果弹窗操作 ------------------------------- */

function closeResultModal() {
  const wasAuthExpired = Boolean(state.result?.authExpired) && !state.demo;
  state.modal = null;
  state.result = null;
  state.applyLoading = false;
  state.applyError = null;
  closeOverlay();
  if (wasAuthExpired) {
    handleAuthExpired();
    return;
  }
  if (state.needsRefresh && state.screen === 'dashboard') {
    refreshDashboardAfterResult();
  }
}

async function refreshDashboardAfterResult() {
  try {
    const demo = Boolean(state.analysis?.demo || state.demo);
    const latest = await api('/api/analysis/latest', { demo, allow404: true });
    if (latest) {
      applyPayload(latest, { preserveView: true });
      renderDashboard({ preserveScroll: true });
    }
  } catch {
    /* 保留现有画面即可 */
  }
}

function handleResultRelogin() {
  state.modal = null;
  state.result = null;
  state.session = null;
  state.analysis = null;
  state.demo = false;
  closeOverlay();
  handleAuthExpired('登录已失效，请重新扫码登录');
}

function handleResultReplan() {
  state.modal = null;
  state.result = null;
  closeOverlay();
  if (state.analysis) openPlanModal();
  else enterLanding();
}

/* ------------------------------- 弹窗渲染协调 ------------------------------- */

function lockBody() {
  clearToast();
  document.body.classList.add('modal-open');
  appRoot.setAttribute('aria-hidden', 'true');
}

function unlockBody() {
  document.body.classList.remove('modal-open');
  appRoot.setAttribute('aria-hidden', 'false');
}

function closeOverlay() {
  stopApplyTimer();
  overlayRoot.innerHTML = '';
  unlockBody();
}

function focusModal(selector) {
  setTimeout(() => {
    const el = overlayRoot.querySelector(selector) || overlayRoot.querySelector('.modal');
    if (el) el.focus({ preventScroll: true });
  }, 30);
}

function renderOverlay() {
  const activeEl = document.activeElement;
  const activePlanKey = activeEl?.getAttribute?.('data-plan-key') || null;
  const previousBody = overlayRoot.querySelector('.modal-body');
  const scrollTop = previousBody?.scrollTop || 0;

  let html = '';
  if (state.modal === 'cookie') html = renderCookieModal();
  else if (state.modal === 'plan') html = state.applyLoading ? renderPlanBusyModal() : renderPlanModal();
  else if (state.modal === 'result') html = renderResultModal();

  overlayRoot.innerHTML = html;
  if (state.modal) {
    document.body.classList.add('modal-open');
    appRoot.setAttribute('aria-hidden', 'true');
  } else {
    document.body.classList.remove('modal-open');
    appRoot.setAttribute('aria-hidden', 'false');
  }

  if (state.modal === 'plan' && !state.applyLoading) {
    const body = overlayRoot.querySelector('.modal-body');
    if (body) body.scrollTop = scrollTop;
    if (activePlanKey) {
      const btn = overlayRoot.querySelector(`[data-plan-key="${CSS.escape(activePlanKey)}"]`);
      if (btn) btn.focus({ preventScroll: true });
    }
  }
}

/* ------------------------------- Cookie 弹窗 ------------------------------- */

function renderCookieModal() {
  const loading = state.cookieLoading;
  return `<div class="modal-backdrop" data-backdrop="cookie">
    <div class="modal modal-sm" role="dialog" aria-modal="true" aria-labelledby="cookie-title" tabindex="-1">
      <div class="modal-head">
        <div class="modal-head-copy">
          <div class="modal-kicker"><span class="eyebrow-mark"></span>COOKIE LOGIN</div>
          <h2 class="modal-title" id="cookie-title">用 Cookie 连接</h2>
          <p class="modal-sub">扫码不方便时的备用方式。Cookie 仅保存在本机，不会上传到任何第三方。</p>
        </div>
        <button type="button" class="modal-close" data-action="close-cookie" aria-label="关闭" ${loading ? 'disabled' : ''}>${icon('x')}</button>
      </div>
      <div class="modal-body">
        <ol class="cookie-steps">
          <li>在浏览器打开 <code>music.163.com</code> 并登录你的账号。</li>
          <li>打开开发者工具 → Network（网络），刷新页面，点开任意一条 <code>music.163.com</code> 请求。</li>
          <li>在 Request Headers 中复制 <code>Cookie</code> 整行（至少包含 <code>MUSIC_U</code>）。</li>
        </ol>
        <form id="cookie-form" autocomplete="off">
          <div class="form-field">
            <label class="form-label" for="cookie-input">粘贴 Cookie</label>
            <textarea id="cookie-input" class="cookie-textarea" name="cookie" spellcheck="false" placeholder="MUSIC_U=...; __csrf=...; NMTID=..." ${loading ? 'disabled' : ''}>${esc(state.cookieValue)}</textarea>
            <p class="form-hint">${icon('lock')}Cookie 相当于账号登录凭据，请只粘贴到这台你信任的本机应用里。</p>
          </div>
          ${state.cookieError ? `<div class="form-error" role="alert">${esc(state.cookieError)}</div>` : ''}
          <div class="modal-footer modal-form-footer">
            <span class="modal-footer-note">${icon('shield')}不保存账号密码；退出登录会清除本地 Cookie。</span>
            <div class="modal-footer-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-action="close-cookie" ${loading ? 'disabled' : ''}>取消</button>
              <button type="submit" class="btn btn-primary btn-sm" ${loading ? 'disabled' : ''}>${loading ? '<span class="spinner light"></span>正在验证…' : `${icon('key')}验证并连接`}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </div>`;
}

/* ------------------------------- 归档方案弹窗 ------------------------------- */

function planModalHeader() {
  return `<div class="modal-head">
    <div class="modal-head-copy">
      <div class="modal-kicker"><span class="eyebrow-mark"></span>REVIEW &amp; CONFIRM</div>
      <h2 class="modal-title">确认归档方案</h2>
      <p class="modal-sub">先看清会写入什么，再决定。你可以返回调整分类，或直接取消。</p>
    </div>
    <button type="button" class="modal-close" data-action="close-plan" aria-label="关闭">${icon('x')}</button>
  </div>`;
}

function renderPlanBusyModal() {
  return `<div class="modal-backdrop" data-backdrop="plan">
    <div class="modal plan-modal" role="dialog" aria-modal="true" aria-labelledby="plan-busy-title" tabindex="-1">
      <div class="modal-head">
        <div class="modal-head-copy">
          <div class="modal-kicker"><span class="eyebrow-mark"></span>WRITING TO NETEASE</div>
          <h2 class="modal-title" id="plan-busy-title">正在写入网易云…</h2>
          <p class="modal-sub">正在创建歌单并把歌曲放进去。写入会自动放慢节奏；请保持页面打开，不要重复点击。</p>
        </div>
      </div>
      <div class="modal-body">
        <div class="plan-busy">
          <span class="spinner lg"></span>
          <h3>歌单正在生成中</h3>
          <p>遇到「操作过于频繁」时，系统会自动等待并重试当前操作，最多重试 3 次；加上写入间隔，可能需要 1–3 分钟。完成后会列出每个歌单的结果；红心不会被取消。</p>
          <div class="plan-busy-timer">已用时 <strong id="apply-elapsed">0 秒</strong></div>
          <div class="plan-busy-steps">
            <span><span class="dot"></span>创建歌单</span>
            <span><span class="dot"></span>添加歌曲</span>
            <span><span class="dot"></span>移出旧分类</span>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function renderPlanKeyGrid() {
  const groups = state.analysis?.groups || [];
  const included = new Set(state.includedKeys || []);
  if (!groups.length) {
    return '<p class="plan-idle-note">红心歌单为空，没有可以归档的分类。</p>';
  }
  return groups
    .map(
      (group) => `<button type="button" class="plan-key ${included.has(group.key) ? 'is-selected' : ''}" data-action="toggle-plan-key" data-plan-key="${esc(group.key)}" data-key="${esc(group.key)}" role="checkbox" aria-checked="${included.has(group.key)}" style="--c:${esc(group.color)}">
        <span class="plan-key-box">${icon('check')}</span>
        <span class="cat-dot"></span>
        <span class="plan-key-label">${esc(group.label)}</span>
        <span class="plan-key-count">${group.count}</span>
      </button>`,
    )
    .join('');
}

function planSamplesMarkup(item) {
  const addSamples = Array.isArray(item.addSamples) ? item.addSamples : [];
  const removeSamples = Array.isArray(item.removeSamples) ? item.removeSamples : [];
  const parts = [];
  if (addSamples.length) {
    parts.push(
      `<div class="plan-samples">${addSamples
        .map(
          (sample) => `<span class="plan-sample">${coverHtml(sample.cover, 48)}<span>${esc(sample.name)}</span></span>`,
        )
        .join('')}${item.addCount > addSamples.length ? `<span class="plan-sample"><span>+${item.addCount - addSamples.length}</span></span>` : ''}</div>`,
    );
  }
  if (removeSamples.length) {
    parts.push(
      `<div class="plan-samples">${removeSamples
        .map((sample) => `<span class="plan-sample">${coverHtml(sample.cover, 48)}<span>移出 · ${esc(sample.name)}</span></span>`)
        .join('')}${item.removeCount > removeSamples.length ? `<span class="plan-sample"><span>+${item.removeCount - removeSamples.length}</span></span>` : ''}</div>`,
    );
  }
  return parts.join('');
}

function renderPlanItems(plan) {
  if (!plan) return '';
  const pending = (plan.items || []).filter((item) => item.pendingCount > 0);
  const idle = (plan.items || []).filter((item) => item.pendingCount === 0);
  const selectedCount = plan.summary?.selectedCount || 0;

  if (selectedCount === 0) {
    return `<div class="plan-empty">
      <div class="plan-empty-icon">${icon('list')}</div>
      <h3>还没有选择分类</h3>
      <p>勾选上方至少一个分类，方案会实时更新。默认不包含「待归类」。</p>
    </div>`;
  }
  if (!pending.length) {
    return `<div class="plan-empty">
      <div class="plan-empty-icon">${icon('check')}</div>
      <h3>这些分类都已归档</h3>
      <p>当前选中的分类没有需要新增或移动的歌曲。可以勾选其他分类，或直接关闭。</p>
    </div>`;
  }

  const items = pending
    .map((item) => {
      const badge = item.isNew
        ? '<span class="plan-badge is-create">新建歌单</span>'
        : item.orphan
          ? '<span class="plan-badge is-reuse">沿用同名歌单</span>'
          : '<span class="plan-badge is-reuse">沿用已有歌单</span>';
      const meta = [];
      if (item.addCount > 0) meta.push(`<span class="delta-add">新增 ${item.addCount} 首</span>`);
      if (item.removeCount > 0) meta.push(`<span class="delta-remove">移出 ${item.removeCount} 首</span>`);
      if (item.alreadyCount > 0) meta.push(`<span>已有 ${item.alreadyCount} 首</span>`);
      if (item.skippedSyncedCount > 0) meta.push(`<span>手动移出 ${item.skippedSyncedCount} 首，保持不动</span>`);
      return `<div class="plan-item">
        <span class="cat-dot" style="--c:${esc(item.color)}"></span>
        <div class="plan-item-main">
          <div class="plan-item-label">${esc(item.label)}</div>
          <div class="plan-item-target">写入 <span class="target-name">${esc(item.targetName || item.playlistName)}</span></div>
          <div class="plan-item-meta">${meta.join('')}</div>
          ${planSamplesMarkup(item)}
        </div>
        <div class="plan-item-side">${badge}</div>
      </div>`;
    })
    .join('');

  const idleNote = idle.length
    ? `<p class="plan-idle-note">已全部归档、无需操作：${idle.map((item) => esc(item.label)).join('、')}</p>`
    : '';

  const moveCallout = plan.summary.removeCount > 0
    ? `<div class="plan-callout">${icon('info')}<span>有 ${plan.summary.removeCount} 首歌曲改了分类：会先加入新歌单，成功后再从原来的「红心归档」歌单移出。红心本身不会被取消。</span></div>`
    : '';

  return `<div class="plan-list">${items}</div>${idleNote}${moveCallout}`;
}

function renderPlanSummary(plan) {
  const summary = plan?.summary || { createCount: 0, addCount: 0, removeCount: 0, selectedCount: 0 };
  return `<div class="plan-summary">
    <div class="plan-summary-item is-red"><div class="num">${summary.createCount || 0}</div><div class="label">新建歌单</div></div>
    <div class="plan-summary-item"><div class="num">${summary.addCount || 0}</div><div class="label">新增歌曲</div></div>
    <div class="plan-summary-item ${summary.removeCount > 0 ? 'is-green' : ''}"><div class="num">${summary.removeCount || 0}</div><div class="label">移出旧分类</div></div>
  </div>
  <div class="plan-summary-note">${icon('shield')}<span>红心不会被修改或取消；不会删除任何现有歌单。复用的歌单会沿用当前名称，新歌单统一命名为「红心归档｜分类名」。</span></div>`;
}

function renderPlanModal() {
  const plan = state.plan;
  const loading = state.planLoading;
  const error = state.planError;
  const groups = state.analysis?.groups || [];
  const included = state.includedKeys || [];
  const uncategorized = groups.find((group) => group.key === 'uncategorized');

  let body = '';
  if (!plan && loading) {
    body = `<div class="plan-loading"><span class="spinner lg"></span><span>正在计算归档方案…</span></div>`;
  } else if (!plan && error) {
    body = `<div class="plan-error">
      <h3>方案没有准备好</h3>
      <p>${esc(error)}</p>
      <button type="button" class="btn btn-secondary btn-sm" data-action="retry-plan">${icon('refresh')}重新获取方案</button>
    </div>`;
  } else if (!plan) {
    body = `<div class="plan-loading"><span class="spinner lg"></span><span>正在计算归档方案…</span></div>`;
  } else {
    body = `
      ${renderPlanSummary(plan)}
      <div class="plan-section-head">
        <h3 class="plan-section-title">选择要写入的分类</h3>
        <span class="plan-section-hint">${loading ? '正在更新方案…' : `已选 ${included.length} / ${groups.length} 类`}</span>
      </div>
      <div class="plan-key-grid">${renderPlanKeyGrid()}</div>
      ${uncategorized && !included.includes('uncategorized') ? `<p class="plan-idle-note">「待归类」${uncategorized.count} 首暂未包含；如果想把它们也放进歌单，可以在上面勾选。</p>` : ''}
      <div class="plan-section-head">
        <h3 class="plan-section-title">本次将执行</h3>
        <span class="plan-section-hint">${loading ? '更新中…' : `${plan.summary.actionableCount} 个歌单有变化`}</span>
      </div>
      ${renderPlanItems(plan)}
      ${state.applyError ? `<div class="form-error" role="alert">${esc(state.applyError)}</div>` : ''}
    `;
  }

  const summary = plan?.summary || null;
  const canApply = Boolean(plan && !loading && !error && summary?.pendingCount > 0 && included.length > 0);
  let buttonLabel;
  if (loading) buttonLabel = '正在更新方案…';
  else if (!plan) buttonLabel = '请稍候…';
  else if (!included.length) buttonLabel = '至少选择一个分类';
  else if (!summary || summary.pendingCount === 0) buttonLabel = '没有需要写入的歌曲';
  else if (summary.addCount > 0 && summary.removeCount > 0) buttonLabel = `确认归档 · 新增 ${summary.addCount} / 移出 ${summary.removeCount}`;
  else if (summary.addCount > 0) buttonLabel = `确认归档 · 新增 ${summary.addCount} 首`;
  else buttonLabel = `确认归档 · 移动 ${summary.removeCount} 首`;

  const errorState = Boolean(error) && !plan;
  return `<div class="modal-backdrop" data-backdrop="plan">
    <div class="modal plan-modal" role="dialog" aria-modal="true" aria-labelledby="plan-title" tabindex="-1">
      <div class="modal-head">
        <div class="modal-head-copy">
          <div class="modal-kicker"><span class="eyebrow-mark"></span>REVIEW &amp; CONFIRM</div>
          <h2 class="modal-title" id="plan-title">确认归档方案</h2>
          <p class="modal-sub">先看清会写入什么，再决定。你可以返回调整分类，或直接取消。</p>
        </div>
        <button type="button" class="modal-close" data-action="close-plan" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-footer">
        <span class="modal-footer-note">${icon('shield')}写入前会逐首校验；红心原样保留。${state.demo ? '当前为演示模式，不会写入真实账号。' : ''}</span>
        <div class="modal-footer-actions">
          <button type="button" class="btn btn-secondary" data-action="close-plan">取消</button>
          ${errorState
            ? `<button type="button" class="btn btn-primary" data-action="retry-plan">${icon('refresh')}重新获取方案</button>`
            : `<button type="button" class="btn btn-primary" data-action="confirm-apply" ${canApply ? '' : 'disabled'}>
                ${loading ? '<span class="spinner light"></span>' : ''}${esc(buttonLabel)}
              </button>`}
        </div>
      </div>
    </div>
  </div>`;
}

/* ------------------------------- 结果弹窗 ------------------------------- */

function renderResultModal() {
  const result = state.result;
  if (!result) return '';
  const summary = result.summary || {};
  const playlists = summary.playlists || [];
  const failedTotal = (summary.failedAdds || 0) + (summary.failedRemovals || 0) + (summary.failedPlaylists || 0);
  const authExpired = Boolean(result.authExpired) && !result.demo;
  const rateLimited = Boolean(result.rateLimited) && !authExpired;
  const ok = Boolean(result.ok) && !authExpired;
  const demo = Boolean(result.demo || state.demo);

  let title;
  let sub;
  if (authExpired) {
    title = '登录已失效。';
    sub = '部分操作可能没有完成。重新登录后再整理一次即可；已经写入的歌单不会重复创建。';
  } else if (rateLimited) {
    title = '先歇一会儿，稍后继续。';
    sub = '自动等待重试后，网易云仍提示操作过于频繁。已经写入的歌曲和歌单会保留；建议等 5 分钟后再重新预览，只会补齐未完成的部分。';
  } else if (ok) {
    title = demo ? '演示完成，各归其位。' : '你的红心，各归其位。';
    sub = demo
      ? `已在演示模式中模拟生成 ${summary.created || 0} 个歌单、写入 ${summary.added || 0} 首歌曲。没有写入任何真实账号。`
      : `已新建 ${summary.created || 0} 个歌单${summary.reused ? `、沿用 ${summary.reused} 个` : ''}，写入 ${summary.added || 0} 首歌曲${summary.removed ? `，移动 ${summary.removed || 0} 首` : ''}。红心原样保留。`;
  } else {
    title = '归档完成了一部分。';
    sub = '为了避免重复，重新预览后只会补齐未完成的部分。已经写入的歌曲和歌单会保留。';
  }

  const stats = [
    { num: summary.created || 0, label: '新建歌单' },
    { num: summary.added || 0, label: '写入歌曲' },
    failedTotal > 0
      ? { num: failedTotal, label: '未完成操作' }
      : { num: summary.removed || 0, label: '移出旧分类' },
  ];

  const listHtml = playlists.length
    ? `<div class="result-list-head"><span>写入结果</span><span>${playlists.length} 个歌单</span></div>
       <div class="result-list">${playlists
         .map((item) => {
           const metaParts = [];
           if (item.added > 0) metaParts.push(`新增 ${item.added} 首`);
           if (item.removed > 0) metaParts.push(`移出 ${item.removed} 首`);
           if (item.failedAdds > 0) metaParts.push(`<span class="err">添加失败 ${item.failedAdds} 首</span>`);
           if (item.failedRemovals > 0) metaParts.push(`<span class="err">移出失败 ${item.failedRemovals} 首</span>`);
           if (!item.playlistId) metaParts.push(`<span class="err">${esc(item.error || '歌单未创建')}</span>`);
           else if (metaParts.length === 0) metaParts.push('无变化');
           const link = !demo && item.url
             ? `<a class="result-item-link" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>打开</span></a>`
             : '';
           return `<div class="result-item">
             <span class="cat-dot" style="--c:${esc(item.color || '#8A8177')}"></span>
             <div class="result-item-main">
               <div class="result-item-name">${esc(item.playlistName || item.label || '歌单')}</div>
               <div class="result-item-meta">${metaParts.join(' · ')}${item.error && item.playlistId ? ` · <span class="err">${esc(item.error)}</span>` : ''}</div>
             </div>
             ${link}
           </div>`;
         })
         .join('')}</div>`
    : '';

  const errorItems = playlists.filter((item) => item.error);
  const errorBlock = errorItems.length
    ? `<div class="result-error-list"><ul>${errorItems.map((item) => `<li>${esc(item.label || item.playlistName)}：${esc(item.error)}</li>`).join('')}</ul></div>`
    : '';

  let actions = '';
  if (authExpired) {
    actions = `<button type="button" class="btn btn-primary" data-action="result-relogin">${icon('key')}重新登录</button>`;
  } else if (ok && demo) {
    actions = `<button type="button" class="btn btn-secondary" data-action="restart-demo">${icon('refresh')}再体验一次</button>
               <button type="button" class="btn btn-primary" data-action="close-result">完成</button>`;
  } else if (ok) {
    actions = `<a class="btn btn-secondary" href="${esc(state.analysis?.archiveUrl || 'https://music.163.com/#/my/m/music/playlist')}" target="_blank" rel="noopener noreferrer">${icon('external')}打开网易云歌单</a>
               <button type="button" class="btn btn-primary" data-action="close-result">完成</button>`;
  } else {
    actions = `<button type="button" class="btn btn-secondary" data-action="close-result">关闭</button>
               <button type="button" class="btn btn-primary" data-action="result-replan">${icon('rotateCcw')}重新预览</button>`;
  }

  const footerNote = authExpired
    ? `<span class="result-footer-note">${icon('lock')}重新登录不会丢失已经写入的歌单</span>`
    : rateLimited
      ? `<span class="result-footer-note">${icon('clock')}建议等待 5 分钟后再重新预览，已完成部分不会重复</span>`
    : demo
      ? `<span class="result-footer-note">${icon('sparkles')}演示模式 · 没有写入你的网易云账号</span>`
      : ok
        ? `<span class="result-footer-note">${icon('shield')}红心没有被修改，可随时去网易云查看歌单</span>`
        : `<span class="result-footer-note">${icon('info')}重新预览后会只补未完成的部分</span>`;

  return `<div class="modal-backdrop" data-backdrop="result">
    <div class="modal result-modal" role="dialog" aria-modal="true" aria-labelledby="result-title" tabindex="-1">
      <div class="result-hero">
        <div class="result-mark ${authExpired ? 'is-error' : ok ? '' : 'is-partial'}">
          ${icon(authExpired ? 'lock' : ok ? 'check' : 'alert')}
        </div>
        <div class="result-head-copy">
          <h2 class="result-title" id="result-title">${esc(title)}</h2>
          <p class="result-sub">${esc(sub)}</p>
        </div>
        <button type="button" class="modal-close" data-action="close-result" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="result-body">
        ${demo && ok ? `<div class="result-demo-note">${icon('sparkles')}<span>这是演示模式：所有歌单都是模拟的，没有写入任何网易云账号。你可以去列表里点击歌曲右侧的分类，试试手动改归类后再归档。</span></div>` : ''}
        <div class="result-stats">${stats.map((item) => `<div class="result-stat"><div class="num">${item.num}</div><div class="label">${item.label}</div></div>`).join('')}</div>
        ${listHtml}
        ${errorBlock}
      </div>
      <div class="result-footer">
        ${footerNote}
        <div class="result-footer-actions">${actions}</div>
      </div>
    </div>
  </div>`;
}

/* ==========================================================================
   初始化
   ========================================================================== */

async function init() {
  bindEvents();

  let demoFlag = false;
  try {
    demoFlag = sessionStorage.getItem(STORAGE_DEMO) === '1';
  } catch {
    demoFlag = false;
  }

  if (demoFlag) {
    state.demo = true;
    try {
      const latest = await api('/api/analysis/latest', { demo: true, allow404: true });
      if (latest) {
        enterDashboard(latest);
        return;
      }
      await beginScan({ demo: true });
      return;
    } catch {
      try {
        sessionStorage.removeItem(STORAGE_DEMO);
      } catch {
        /* ignore */
      }
      state.demo = false;
    }
  }

  try {
    const session = await api('/api/session', { demo: false });
    if (session?.loggedIn && session.user) {
      state.session = { user: session.user };
      try {
        const latest = await api('/api/analysis/latest', { demo: false, allow404: true });
        if (latest) {
          enterDashboard(latest);
          return;
        }
      } catch (error) {
        if (isAuthError(error)) {
          state.session = null;
          enterLanding({ message: '登录已失效，请重新扫码登录' });
          return;
        }
        await beginScan({ demo: false });
        return;
      }
      await beginScan({ demo: false });
      return;
    }
  } catch {
    state.session = null;
  }

  enterLanding();
}

init().catch((error) => {
  console.error(error);
  appRoot.innerHTML = `<div class="boot-screen"><div class="boot-mark">${logoMark()}</div><p class="boot-word">红心归档</p><p class="boot-sub">启动时遇到了一点问题，请刷新页面重试。</p></div>`;
});
