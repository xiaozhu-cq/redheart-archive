import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import express from 'express';
import {
  APP_NAME,
  APP_SUBTITLE,
  APP_VERSION,
  DATA_DIR,
  HOST,
  PORT,
  PUBLIC_DIR,
  SESSION_FILE,
} from './config.js';
import {
  clearSession,
  ensureDataDirs,
  getSession,
  saveSession,
} from './store.js';
import {
  NeteaseError,
  getAccount,
  importCookieText,
  isAuthError,
  logout,
  qrCheck,
  qrStart,
} from './netease.js';
import {
  getDemoLatest,
  getJob,
  getLatestAnalysis,
  moveDemoTrack,
  moveTrack,
  publicJob,
  startAnalysis,
  switchDemoScheme,
  switchScheme,
} from './analyzer.js';
import {
  PlannerError,
  applyPlan,
  previewPlan,
} from './planner.js';
import { getDemoRuntime, resetDemoRuntime } from './demo.js';
import { flushWikiCache } from './store.js';

const QR_TTL_MS = 5 * 60 * 1000;
const pendingQr = new Map();

function httpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function isDemoRequest(req) {
  return (
    req.get('x-demo-mode') === '1' ||
    req.query?.demo === '1' ||
    req.query?.demo === 'true' ||
    req.body?.demo === true
  );
}

function getSessionOrThrow() {
  const session = getSession();
  if (!session.cookie || !session.user?.uid) {
    throw httpError(401, 'AUTH_REQUIRED', '请先扫码登录网易云音乐');
  }
  return session;
}

function cleanupPendingQr() {
  const now = Date.now();
  for (const [key, entry] of pendingQr) {
    if (now - entry.createdAt > QR_TTL_MS) pendingQr.delete(key);
  }
  if (pendingQr.size > 12) {
    const entries = [...pendingQr.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (const [key] of entries.slice(0, pendingQr.size - 12)) pendingQr.delete(key);
  }
}

async function resolveAccount(cookieJar) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const user = await getAccount(cookieJar);
      if (user?.uid) return user;
    } catch (error) {
      if (attempt === 2) throw error;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' data: https://*.music.126.net https://*.126.net https://*.163.com",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "font-src 'self' data:",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  next();
}

function checkLocalHost(req, res, next) {
  const hostHeader = req.headers.host || '';
  let hostname = '';
  try {
    hostname = new URL(`http://${hostHeader}`).hostname;
  } catch {
    hostname = '';
  }
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (!allowedHosts.has(hostname)) {
    return res.status(403).json({
      error: { code: 'FORBIDDEN_HOST', message: '红心归档仅允许通过本机地址访问' },
    });
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const parsed = new URL(origin);
        const local = allowedHosts.has(parsed.hostname);
        const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
        const localPort = Number(req.socket.localPort);
        if (!local || port !== localPort) {
          return res.status(403).json({
            error: { code: 'FORBIDDEN_ORIGIN', message: '拒绝来自非本机页面的写入请求' },
          });
        }
      } catch {
        return res.status(403).json({
          error: { code: 'FORBIDDEN_ORIGIN', message: '拒绝无法识别的来源' },
        });
      }
    }
  }
  return next();
}

function apiErrorResponse(res, error) {
  if (error instanceof PlannerError) {
    return res.status(error.status || 400).json({
      error: { code: error.code || 'PLAN_FAILED', message: error.message },
    });
  }
  if (isAuthError(error)) {
    clearSession();
    return res.status(401).json({
      error: { code: 'AUTH_EXPIRED', message: '登录已失效，请重新扫码登录' },
    });
  }
  if (error instanceof NeteaseError) {
    const statusMap = {
      RATE_LIMITED: 429,
      UPSTREAM_UNAVAILABLE: 502,
      NOT_FOUND: 404,
      BAD_REQUEST: 400,
      AUTH_EXPIRED: 401,
      LIKED_NOT_FOUND: 404,
    };
    const status = statusMap[error.code] || (error.status >= 400 && error.status < 600 ? error.status : 502);
    return res.status(status).json({
      error: { code: error.code || 'NETEASE_ERROR', message: error.message },
    });
  }
  const status = error?.status && error.status >= 400 && error.status < 600 ? error.status : 500;
  const code = error?.code && typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR';
  if (status >= 500) console.error('[server] 请求失败：', error?.message || error);
  return res.status(status).json({
    error: {
      code,
      message: error?.message || '服务器开小差了，请稍后重试',
    },
  });
}

export function createApp() {
  ensureDataDirs();
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(checkLocalHost);
  app.use(express.json({ limit: '256kb' }));

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, app: APP_NAME, version: APP_VERSION, port: req.socket.localPort });
  });

  /* ------------------------------- 会话与登录 ------------------------------- */

  app.get('/api/session', (req, res, next) => {
    try {
      const session = getSession();
      res.json({
        loggedIn: Boolean(session.cookie && session.user?.uid),
        user: session.user || null,
        savedAt: session.savedAt || null,
        demoAvailable: true,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/qr', async (req, res, next) => {
    try {
      cleanupPendingQr();
      const qr = await qrStart();
      pendingQr.set(qr.key, { jar: qr.jar, createdAt: Date.now() });
      res.json({
        key: qr.key,
        qrurl: qr.qrurl,
        qrimg: qr.qrimg,
        expiresIn: Math.round(QR_TTL_MS / 1000),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/auth/qr/:key', async (req, res, next) => {
    const key = String(req.params.key || '');
    try {
      const pending = pendingQr.get(key);
      if (!pending) {
        return res.json({ code: 800, message: '二维码已过期，请刷新', loggedIn: false });
      }
      if (Date.now() - pending.createdAt > QR_TTL_MS) {
        pendingQr.delete(key);
        return res.json({ code: 800, message: '二维码已过期，请刷新', loggedIn: false });
      }

      let result;
      try {
        result = await qrCheck(key, pending.jar);
      } catch (error) {
        if (isAuthError(error)) {
          return res.json({ code: 800, message: '二维码已失效，请刷新', loggedIn: false });
        }
        return res.json({
          code: 502,
          message: '网络有点波动，正在重试…',
          retry: true,
          loggedIn: false,
        });
      }

      pending.jar = result.jar || pending.jar;
      if (result.code === 800) {
        pendingQr.delete(key);
        return res.json({ code: 800, message: '二维码已过期，请刷新', loggedIn: false });
      }
      if (result.code === 801 || result.code === 802) {
        pendingQr.set(key, { ...pending, jar: pending.jar });
        return res.json({
          code: result.code,
          message: result.message || (result.code === 801 ? '等待扫码' : '已扫码，请在手机上确认'),
          loggedIn: false,
        });
      }
      if (result.code !== 803) {
        pendingQr.set(key, { ...pending, jar: pending.jar });
        return res.json({
          code: 502,
          message: result.message || '登录状态确认中，请稍候…',
          retry: true,
          loggedIn: false,
        });
      }

      // 803：授权成功，确认凭据与账号信息。
      if (!pending.jar.MUSIC_U) {
        pendingQr.set(key, { ...pending, jar: pending.jar });
        return res.json({
          code: 502,
          message: '登录凭据尚未就绪，请稍候…',
          retry: true,
          loggedIn: false,
        });
      }
      let user;
      try {
        user = await resolveAccount(pending.jar);
      } catch (error) {
        if (isAuthError(error)) {
          pendingQr.delete(key);
          return res.json({ code: 800, message: '登录已失效，请刷新二维码重试', loggedIn: false });
        }
        throw error;
      }
      if (!user) {
        pendingQr.set(key, { ...pending, jar: pending.jar });
        return res.json({
          code: 502,
          message: '正在确认账号信息，请稍候…',
          retry: true,
          loggedIn: false,
        });
      }
      pendingQr.delete(key);
      saveSession({ cookie: pending.jar, user });
      res.json({
        code: 803,
        message: '授权登录成功',
        loggedIn: true,
        user,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/cookie', async (req, res, next) => {
    try {
      const raw = req.body?.cookie;
      const jar = importCookieText(raw);
      let user;
      try {
        user = await resolveAccount(jar);
      } catch (error) {
        if (isAuthError(error) || error instanceof NeteaseError) {
          throw httpError(401, 'INVALID_COOKIE', 'Cookie 无效或已过期，请重新获取');
        }
        throw error;
      }
      if (!user) {
        throw httpError(401, 'INVALID_COOKIE', 'Cookie 无效或已过期，请重新获取');
      }
      saveSession({ cookie: jar, user });
      res.json({ ok: true, user });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const session = getSession();
      if (session.cookie) await logout(session.cookie);
      clearSession();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  function requireMode(req) {
    const demo = isDemoRequest(req);
    if (demo) return { demo: true, uid: null, cookie: null, session: null };
    const session = getSessionOrThrow();
    return { demo: false, uid: session.user.uid, cookie: session.cookie, session };
  }

  /* ------------------------------- 分析任务 ------------------------------- */

  app.post('/api/analysis', async (req, res, next) => {
    try {
      const mode = requireMode(req);
      const job = await startAnalysis({
        uid: mode.uid,
        cookie: mode.cookie,
        demo: mode.demo,
        fast: req.body?.fast === true,
      });
      res.json(publicJob(job));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/analysis/latest', (req, res, next) => {
    try {
      const demo = isDemoRequest(req);
      if (demo) {
        const payload = getDemoLatest();
        if (!payload) throw httpError(404, 'NO_ANALYSIS', '演示尚未开始');
        return res.json(payload);
      }
      const session = getSessionOrThrow();
      const payload = getLatestAnalysis(session.user.uid);
      if (!payload) throw httpError(404, 'NO_ANALYSIS', '还没有分析结果，请先扫描红心');
      return res.json(payload);
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/analysis/job/:id', (req, res, next) => {
    try {
      const job = getJob(String(req.params.id || ''));
      if (!job) throw httpError(404, 'JOB_NOT_FOUND', '分析任务不存在或已过期');
      const demo = isDemoRequest(req);
      if (Boolean(job.demo) !== Boolean(demo)) {
        throw httpError(404, 'JOB_NOT_FOUND', '分析任务不存在或已过期');
      }
      if (!demo) {
        const session = getSession();
        if (!session.user?.uid || String(session.user.uid) !== String(job.uid)) {
          if (job.error?.code === 'AUTH_EXPIRED') return res.json(publicJob(job));
          throw httpError(401, 'AUTH_REQUIRED', '请先扫码登录网易云音乐');
        }
      }
      return res.json(publicJob(job));
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/analysis/scheme', (req, res, next) => {
    try {
      const mode = requireMode(req);
      const scheme = String(req.body?.scheme || '');
      const payload = mode.demo
        ? switchDemoScheme(scheme)
        : switchScheme({ uid: mode.uid, scheme });
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/analysis/move', (req, res, next) => {
    try {
      const mode = requireMode(req);
      const trackId = String(req.body?.trackId || '');
      const categoryKey = req.body?.categoryKey ? String(req.body.categoryKey) : null;
      const reset = req.body?.reset === true;
      if (!trackId) throw httpError(400, 'BAD_REQUEST', '缺少歌曲 ID');
      const payload = mode.demo
        ? moveDemoTrack({ trackId, categoryKey, reset })
        : moveTrack({ uid: mode.uid, trackId, categoryKey, reset });
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------- 归档方案 ------------------------------- */

  app.post('/api/plan/preview', async (req, res, next) => {
    try {
      const mode = requireMode(req);
      const plan = await previewPlan({
        uid: mode.uid,
        cookie: mode.cookie,
        demo: mode.demo,
        scheme: req.body?.scheme ? String(req.body.scheme) : undefined,
        includedKeys: req.body?.includedKeys,
      });
      res.json(plan);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/plan/apply', async (req, res, next) => {
    try {
      const mode = requireMode(req);
      const planId = String(req.body?.planId || '');
      if (!planId) throw httpError(400, 'BAD_REQUEST', '缺少方案 ID');
      const result = await applyPlan({
        planId,
        uid: mode.uid,
        cookie: mode.cookie,
        demo: mode.demo,
      });
      if (result.authExpired) clearSession();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/demo/reset', (req, res, next) => {
    try {
      resetDemoRuntime();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------- 静态页面 ------------------------------- */

  app.use(
    express.static(PUBLIC_DIR, {
      index: false,
      etag: true,
      setHeaders(res, filePath) {
        if (/\.(?:html|js|css)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );

  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
  });

  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  // 捕获 API 抛出的错误
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: { code: 'BAD_JSON', message: '请求数据格式不正确' },
      });
    }
    return apiErrorResponse(res, error);
  });

  return app;
}

function openBrowser(url) {
  try {
    const platform = process.platform;
    let command = 'open';
    let args = [url];
    if (platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (platform !== 'darwin') {
      command = 'xdg-open';
    }
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (error) {
    console.warn('[server] 自动打开浏览器失败，请手动访问上方地址：', error.message);
  }
}

function listenWithFallback(app, startPort) {
  return new Promise((resolve, reject) => {
    let port = startPort;
    let attempts = 0;
    const tryListen = () => {
      const server = app.listen(port, HOST);
      server.once('listening', () => {
        const address = server.address();
        const actualPort = address && typeof address === 'object' ? address.port : port;
        resolve({ server, port: actualPort });
      });
      server.once('error', (error) => {
        if (error.code === 'EADDRINUSE' && attempts < 12) {
          attempts += 1;
          port += 1;
          tryListen();
        } else {
          reject(error);
        }
      });
    };
    tryListen();
  });
}

export async function startServer({
  port = PORT,
  open = false,
  quiet = false,
  handleSignals = true,
} = {}) {
  ensureDataDirs();
  const app = createApp();
  const { server, port: actualPort } = await listenWithFallback(app, port);
  const url = `http://${HOST}:${actualPort}`;

  if (!quiet) {
    const lines = [
      '',
      '  ♥  红心归档 · HEART ARCHIVE',
      `     把喜欢，放回它该在的地方。  v${APP_VERSION}`,
      '',
      `  本地地址   ${url}`,
      `  数据目录   ${DATA_DIR}`,
      `  登录文件   ${SESSION_FILE}`,
      '',
      '  仅监听本机 127.0.0.1，不会上传你的账号信息。',
      '  按 Ctrl+C 退出。',
      '',
    ];
    console.log(lines.join('\n'));
  }

  if (open) {
    setTimeout(() => openBrowser(url), 400);
  }

  const shutdown = () => {
    try {
      flushWikiCache();
    } catch {
      /* ignore */
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1200).unref();
  };
  if (handleSignals) {
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }

  return { app, server, port: actualPort, url };
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const args = process.argv.slice(2);
  const open = args.includes('--open') || process.env.HEART_ARCHIVE_OPEN === '1';
  let port = PORT;
  const portIndex = args.indexOf('--port');
  if (portIndex !== -1 && args[portIndex + 1]) {
    const parsed = Number.parseInt(args[portIndex + 1], 10);
    if (Number.isFinite(parsed) && parsed > 0) port = parsed;
  }
  startServer({ port, open }).catch((error) => {
    console.error('启动失败：', error.message);
    process.exit(1);
  });
}
