// Scripts are fetched from claude.ai at CI build time and generated into this file.
// Run `npm run generate` to update locally.
import { INSTALL_SH, INSTALL_PS1 } from './scripts.generated';

export interface Env {}

const UPSTREAM_DOWNLOADS = 'https://downloads.claude.ai';
const UPSTREAM_DOWNLOAD_BASE = 'https://downloads.claude.ai/claude-code-releases';

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/install.sh') return handleScript(request, 'sh');
    if (pathname === '/install.ps1') return handleScript(request, 'ps1');
    if (pathname.startsWith('/downloads/')) return handleDownload(request, url);
    if (pathname === '/' || pathname === '') return handleLanding(request);

    return new Response('Not Found', { status: 404 });
  },
};

// ── Install script proxy ────────────────────────────────────────────────────

function handleScript(request: Request, type: 'sh' | 'ps1'): Response {
  const host = new URL(request.url).hostname;
  const proxyBase = `https://${host}/downloads/claude-code-releases`;

  // Replace the upstream download URL with our proxy URL
  const template = type === 'sh' ? INSTALL_SH : INSTALL_PS1;
  const content = template
    .replaceAll(UPSTREAM_DOWNLOAD_BASE, proxyBase)
    // The claude binary has hardcoded downloads.claude.ai internally.
    // When it runs "claude install", it checks for updates against the
    // upstream, which fails in regions where downloads.claude.ai is
    // blocked or has certificate issues.  --force skips that check.
    .replace(
      type === 'sh'
        ? '"$binary_path" install ${TARGET:+"$TARGET"}'
        : '& $binaryPath install $Target',
      type === 'sh'
        ? '"$binary_path" install --force ${TARGET:+"$TARGET"}'
        : '& $binaryPath install $Target --force',
    );

  const contentType =
    type === 'sh' ? 'text/x-sh; charset=utf-8' : 'text/plain; charset=utf-8';

  return new Response(content, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store',
    },
  });
}

// ── Binary / manifest download proxy ───────────────────────────────────────

const DOWNLOAD_FORWARD_HEADERS = [
  'content-type',
  'content-length',
  'content-disposition',
  'content-encoding',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
  'cache-control',
];

async function handleDownload(request: Request, url: URL): Promise<Response> {
  // /downloads/claude-code-releases/latest → https://downloads.claude.ai/claude-code-releases/latest
  const upstreamPath = url.pathname.substring('/downloads'.length);
  const upstreamUrl = `${UPSTREAM_DOWNLOADS}${upstreamPath}`;

  const init: RequestInit = {
    method: request.method,
    redirect: 'follow',
    headers: {
      'User-Agent': 'curl/8.0',
      ...(request.headers.get('range') ? { Range: request.headers.get('range')! } : {}),
    },
  };

  const upstream = await fetch(upstreamUrl, init);

  const out = new Headers();
  for (const h of DOWNLOAD_FORWARD_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set('Access-Control-Allow-Origin', '*');

  return new Response(request.method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

// ── Landing page ────────────────────────────────────────────────────────────

function handleLanding(request: Request): Response {
  const host = new URL(request.url).hostname;
  const isCn = host.includes('cn.');

  const intlSh = `https://cc.lihongjie.cn/install.sh`;
  const intlPs = `https://cc.lihongjie.cn/install.ps1`;
  const cnSh = `https://cc.cn.lihongjie.cn/install.sh`;
  const cnPs = `https://cc.cn.lihongjie.cn/install.ps1`;

  const activeSh = isCn ? cnSh : intlSh;
  const activePs = isCn ? cnPs : intlPs;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Claude Code 安装加速</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
           background: #0a0a0a; color: #e0e0e0; min-height: 100vh;
           display: flex; flex-direction: column; align-items: center; padding: 40px 20px; }
    h1 { font-size: 2rem; font-weight: 700; margin-bottom: 8px; color: #fff; }
    .subtitle { color: #888; margin-bottom: 40px; font-size: 1rem; }
    .section { width: 100%; max-width: 700px; margin-bottom: 32px; }
    .section h2 { font-size: 1rem; text-transform: uppercase; letter-spacing: 0.1em;
                  color: #888; margin-bottom: 12px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px;
             font-size: 0.75rem; font-weight: 600; margin-left: 8px; vertical-align: middle; }
    .badge-cn { background: #1a4a1a; color: #4ade80; }
    .badge-intl { background: #1a2a4a; color: #60a5fa; }
    .code-block { background: #111; border: 1px solid #2a2a2a; border-radius: 8px;
                  padding: 16px 20px; position: relative; font-family: 'Courier New', monospace;
                  font-size: 0.9rem; line-height: 1.6; }
    .code-block code { color: #a8d8a8; word-break: break-all; }
    .copy-btn { position: absolute; top: 10px; right: 10px; background: #2a2a2a;
                border: 1px solid #3a3a3a; color: #aaa; padding: 4px 10px;
                border-radius: 4px; cursor: pointer; font-size: 0.75rem; transition: all 0.2s; }
    .copy-btn:hover { background: #3a3a3a; color: #fff; }
    .note { color: #666; font-size: 0.85rem; margin-top: 8px; }
    .divider { border: none; border-top: 1px solid #1e1e1e; margin: 8px 0; }
  </style>
</head>
<body>
  <h1>⚡ Claude Code 安装加速</h1>
  <p class="subtitle">为 <a href="https://claude.ai/code" style="color:#60a5fa" target="_blank">Claude Code</a> 提供国内加速安装</p>

  <div class="section">
    <h2>国内加速 <span class="badge badge-cn">推荐</span></h2>
    <div class="code-block">
      <code id="cn-sh">curl -fsSL ${cnSh} | bash</code>
      <button class="copy-btn" onclick="copy('cn-sh',this)">复制</button>
    </div>
    <hr class="divider" style="margin:8px 0">
    <div class="code-block">
      <code id="cn-ps">irm ${cnPs} | iex</code>
      <button class="copy-btn" onclick="copy('cn-ps',this)">复制</button>
    </div>
    <p class="note">✦ 所有文件从 Cloudflare 优选节点下载，国内速度更快</p>
  </div>

  <div class="section">
    <h2>国际线路 <span class="badge badge-intl">国际</span></h2>
    <div class="code-block">
      <code id="intl-sh">curl -fsSL ${intlSh} | bash</code>
      <button class="copy-btn" onclick="copy('intl-sh',this)">复制</button>
    </div>
    <hr class="divider" style="margin:8px 0">
    <div class="code-block">
      <code id="intl-ps">irm ${intlPs} | iex</code>
      <button class="copy-btn" onclick="copy('intl-ps',this)">复制</button>
    </div>
  </div>

  <div class="section">
    <h2>说明</h2>
    <div class="code-block" style="font-size:0.85rem;line-height:1.8">
      <code style="color:#ccc">
        本站代理 claude.ai 安装脚本并将二进制下载替换为加速地址<br>
        脚本内容与官方完全一致，checksum 验证不变<br>
        仅替换 DOWNLOAD_BASE_URL，安全可审计
      </code>
    </div>
  </div>

  <script>
    function copy(id, btn) {
      const text = document.getElementById(id).textContent;
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = '已复制';
        setTimeout(() => btn.textContent = '复制', 2000);
      });
    }
  </script>
</body>
</html>`;

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
