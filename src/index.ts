export interface Env {}

const UPSTREAM_DOWNLOADS = 'https://downloads.claude.ai';
const UPSTREAM_DOWNLOAD_BASE = 'https://downloads.claude.ai/claude-code-releases';

// ── Embedded install scripts ────────────────────────────────────────────────
// claude.ai geo-blocks Cloudflare Worker IPs, so we embed the scripts
// directly and only replace the DOWNLOAD_BASE_URL at request time.
// Update these strings when Anthropic releases a new version of the scripts.

const INSTALL_SH = `#!/bin/bash

set -e

# Parse command line arguments
TARGET="$1"  # Optional target parameter

# Validate target if provided
if [[ -n "$TARGET" ]] && [[ ! "$TARGET" =~ ^(stable|latest|[0-9]+\\.[0-9]+\\.[0-9]+(-[^[:space:]]+)?)$ ]]; then
    echo "Usage: $0 [stable|latest|VERSION]" >&2
    exit 1
fi

DOWNLOAD_BASE_URL="https://downloads.claude.ai/claude-code-releases"
DOWNLOAD_DIR="$HOME/.claude/downloads"

# Check for required dependencies
DOWNLOADER=""
if command -v curl >/dev/null 2>&1; then
    DOWNLOADER="curl"
elif command -v wget >/dev/null 2>&1; then
    DOWNLOADER="wget"
else
    echo "Either curl or wget is required but neither is installed" >&2
    exit 1
fi

# Check if jq is available (optional)
HAS_JQ=false
if command -v jq >/dev/null 2>&1; then
    HAS_JQ=true
fi

# Download function that works with both curl and wget
download_file() {
    local url="$1"
    local output="$2"
    
    if [ "$DOWNLOADER" = "curl" ]; then
        if [ -n "$output" ]; then
            curl -fsSL -o "$output" "$url"
        else
            curl -fsSL "$url"
        fi
    elif [ "$DOWNLOADER" = "wget" ]; then
        if [ -n "$output" ]; then
            wget -q -O "$output" "$url"
        else
            wget -q -O - "$url"
        fi
    else
        return 1
    fi
}

# Simple JSON parser for extracting checksum when jq is not available
get_checksum_from_manifest() {
    local json="$1"
    local platform="$2"
    
    # Normalize JSON to single line and extract checksum
    json=$(echo "$json" | tr -d '\\n\\r\\t' | sed 's/ \\+/ /g')
    
    # Extract checksum for platform using bash regex
    if [[ $json =~ "\\"$platform\\"[^}]*\\"checksum\\"[[:space:]]*:[[:space:]]*\\"([a-f0-9]{64})\\"" ]]; then
        echo "\${BASH_REMATCH[1]}"
        return 0
    fi
    
    return 1
}

# Detect platform
case "$(uname -s)" in
    Darwin) os="darwin" ;;
    Linux) os="linux" ;;
    MINGW*|MSYS*|CYGWIN*) echo "Windows is not supported by this script. See https://code.claude.com/docs for installation options." >&2; exit 1 ;;
    *) echo "Unsupported operating system: $(uname -s). See https://code.claude.com/docs for supported platforms." >&2; exit 1 ;;
esac

case "$(uname -m)" in
    x86_64|amd64) arch="x64" ;;
    arm64|aarch64) arch="arm64" ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

# Detect Rosetta 2 on macOS: if the shell is running as x64 under Rosetta on an ARM Mac,
# download the native arm64 binary instead of the x64 one
if [ "$os" = "darwin" ] && [ "$arch" = "x64" ]; then
    if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = "1" ]; then
        arch="arm64"
    fi
fi

# Check for musl on Linux and adjust platform accordingly
if [ "$os" = "linux" ]; then
    if [ -f /lib/libc.musl-x86_64.so.1 ] || [ -f /lib/libc.musl-aarch64.so.1 ] || ldd /bin/ls 2>&1 | grep -q musl; then
        platform="linux-\${arch}-musl"
    else
        platform="linux-\${arch}"
    fi
else
    platform="\${os}-\${arch}"
fi
mkdir -p "$DOWNLOAD_DIR"

# Always download latest version (which has the most up-to-date installer)
version=$(download_file "$DOWNLOAD_BASE_URL/latest")

# Reject non-version content (e.g. an HTML error page) before it reaches the manifest URL
if [[ ! "$version" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+ ]]; then
    echo "Failed to get a valid version from downloads.claude.ai (got unexpected content)." >&2
    echo "This can happen if the download service is unreachable or not available in your region - see https://www.anthropic.com/supported-countries" >&2
    exit 1
fi

# Download manifest and extract checksum
manifest_json=$(download_file "$DOWNLOAD_BASE_URL/$version/manifest.json")

# Use jq if available, otherwise fall back to pure bash parsing
if [ "$HAS_JQ" = true ]; then
    checksum=$(echo "$manifest_json" | jq -r ".platforms[\\"$platform\\"].checksum // empty")
else
    checksum=$(get_checksum_from_manifest "$manifest_json" "$platform")
fi

# Validate checksum format (SHA256 = 64 hex characters)
if [ -z "$checksum" ] || [[ ! "$checksum" =~ ^[a-f0-9]{64}$ ]]; then
    echo "Platform $platform not found in manifest" >&2
    exit 1
fi

# Download and verify
binary_path="$DOWNLOAD_DIR/claude-$version-$platform"
if ! download_file "$DOWNLOAD_BASE_URL/$version/$platform/claude" "$binary_path"; then
    echo "Download failed" >&2
    rm -f "$binary_path"
    exit 1
fi

# Pick the right checksum tool
if [ "$os" = "darwin" ]; then
    actual=$(shasum -a 256 "$binary_path" | cut -d' ' -f1)
else
    actual=$(sha256sum "$binary_path" | cut -d' ' -f1)
fi

if [ "$actual" != "$checksum" ]; then
    echo "Checksum verification failed" >&2
    rm -f "$binary_path"
    exit 1
fi

chmod +x "$binary_path"

# Run claude install to set up launcher and shell integration
echo "Setting up Claude Code..."
"$binary_path" install \${TARGET:+"$TARGET"}

# Clean up downloaded file
rm -f "$binary_path"

echo ""
echo "✅ Installation complete!"
echo ""
`;

const INSTALL_PS1 = `param(
    [Parameter(Position=0)]
    [ValidatePattern('^(stable|latest|\\d+\\.\\d+\\.\\d+(-[^\\s]+)?)$')]
    [string]$Target = "latest"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = 'SilentlyContinue'

# Check for 32-bit Windows
if (-not [Environment]::Is64BitProcess) {
    Write-Error "Claude Code does not support 32-bit Windows. Please use a 64-bit version of Windows."
    exit 1
}

$DOWNLOAD_BASE_URL = "https://downloads.claude.ai/claude-code-releases"
$DOWNLOAD_DIR = "$env:USERPROFILE\\.claude\\downloads"

# Use native ARM64 binary on ARM64 Windows, x64 otherwise
if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") {
    $platform = "win32-arm64"
} else {
    $platform = "win32-x64"
}
New-Item -ItemType Directory -Force -Path $DOWNLOAD_DIR | Out-Null

# Always download latest version (which has the most up-to-date installer)
try {
    $version = Invoke-RestMethod -Uri "$DOWNLOAD_BASE_URL/latest" -ErrorAction Stop
}
catch {
    Write-Error "Failed to get latest version: $_"
    exit 1
}

# Reject non-version content (e.g. an HTML error page) before it reaches the manifest URL
if ($version -notmatch '^\\d+\\.\\d+\\.\\d+') {
    Write-Error "Failed to get a valid version from downloads.claude.ai (got unexpected content). This can happen if the download service is unreachable or not available in your region - see https://www.anthropic.com/supported-countries"
    exit 1
}

try {
    $manifest = Invoke-RestMethod -Uri "$DOWNLOAD_BASE_URL/$version/manifest.json" -ErrorAction Stop
    $checksum = $manifest.platforms.$platform.checksum

    if (-not $checksum) {
        Write-Error "Platform $platform not found in manifest"
        exit 1
    }
}
catch {
    Write-Error "Failed to get manifest: $_"
    exit 1
}

# Download and verify
$binaryPath = "$DOWNLOAD_DIR\\claude-$version-$platform.exe"
try {
    Invoke-WebRequest -Uri "$DOWNLOAD_BASE_URL/$version/$platform/claude.exe" -OutFile $binaryPath -ErrorAction Stop
}
catch {
    Write-Error "Failed to download binary: $_"
    if (Test-Path $binaryPath) {
        Remove-Item -Force $binaryPath
    }
    exit 1
}

# Calculate checksum
$actualChecksum = (Get-FileHash -Path $binaryPath -Algorithm SHA256).Hash.ToLower()

if ($actualChecksum -ne $checksum) {
    Write-Error "Checksum verification failed"
    Remove-Item -Force $binaryPath
    exit 1
}

# Run claude install to set up launcher and shell integration
Write-Output "Setting up Claude Code..."
try {
    if ($Target) {
        & $binaryPath install $Target
    }
    else {
        & $binaryPath install
    }
    # Native exit codes don't trigger $ErrorActionPreference - capture explicitly
    $installExitCode = $LASTEXITCODE
}
finally {
    try {
        # Clean up downloaded file
        # Wait a moment for any file handles to be released
        Start-Sleep -Seconds 1
        Remove-Item -Force $binaryPath
    }
    catch {
        Write-Warning "Could not remove temporary file: $binaryPath"
    }
}

if ($installExitCode -ne 0) {
    Write-Error "Installation failed (exit code $installExitCode)"
    exit $installExitCode
}

Write-Output ""
Write-Output "$([char]0x2705) Installation complete!"
Write-Output ""
`;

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
  const content = template.replaceAll(UPSTREAM_DOWNLOAD_BASE, proxyBase);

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
