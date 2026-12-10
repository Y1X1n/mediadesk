<#
.SYNOPSIS
  MediaDesk v6.1 反作弊总门禁（Windows PowerShell 5.1 兼容）。

.DESCRIPTION
  按 docs/REVIEW_FIX_v6.1_SELF_OWNED_ENGINE.md §7.2 执行 6 项检查，任何一项失败立即非零退出：
  1) 第三方解析与渠道 OAuth 零残留扫描
  2) 僵尸文件零残留检查
  3) 麦田真实采集特征字符串检查
  4) typecheck + lint 全绿
  5) 单元测试全绿
  6) 生产构建 + 实网热点冒烟（pnpm verify:hotspots）

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-v6.1-gate.ps1
#>

[CmdletBinding()]
param(
  [switch]$SkipBuild,
  [switch]$SkipLive
)

$ErrorActionPreference = 'Continue'
$script:Failures = @()
$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Write-Section([string]$Title) {
  Write-Host ''
  Write-Host ('=' * 78) -ForegroundColor Cyan
  Write-Host $Title -ForegroundColor Cyan
  Write-Host ('=' * 78) -ForegroundColor Cyan
}

function Write-Pass([string]$Message) {
  Write-Host ('[PASS] ' + $Message) -ForegroundColor Green
}

function Write-Fail([string]$Message) {
  Write-Host ('[FAIL] ' + $Message) -ForegroundColor Red
  $script:Failures += $Message
}

function Write-Info([string]$Message) {
  Write-Host ('[INFO] ' + $Message) -ForegroundColor Gray
}

function Invoke-Native([string]$Command, [string[]]$Arguments, [string]$Label) {
  Write-Info ("执行：" + $Command + ' ' + ($Arguments -join ' '))
  & $Command @Arguments
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    Write-Fail ($Label + " 退出码 " + $code)
    return $false
  }
  Write-Pass $Label
  return $true
}

Push-Location $script:RepoRoot
try {
  # ---------------------------------------------------------------------------
  Write-Section '1/6 第三方解析与渠道 OAuth 零残留扫描'
  # ---------------------------------------------------------------------------
  $forbiddenPattern = 'tikhub|TikHub|resolveTikhub|mapTikhub|ChannelOAuth|api\.tikhub\.io|analytics\.oauthConnect'
  $scanRoots = @('packages/server/src', 'packages/web/src')
  $hits = @()
  foreach ($root in $scanRoots) {
    $fullRoot = Join-Path $script:RepoRoot $root
    if (-not (Test-Path $fullRoot)) { continue }
    $found = Get-ChildItem -Path $fullRoot -Recurse -File -Include '*.ts', '*.tsx' |
      Select-String -Pattern $forbiddenPattern -AllMatches
    if ($found) { $hits += $found }
  }
  if ($hits.Count -gt 0) {
    foreach ($hit in $hits) {
      Write-Host ('  ' + $hit.Path + ':' + $hit.LineNumber + ' -> ' + $hit.Line.Trim()) -ForegroundColor Red
    }
    Write-Fail ("第三方解析/渠道 OAuth 残留 " + $hits.Count + " 处，必须为 0")
  } else {
    Write-Pass '禁词命中数 = 0'
  }

  # ---------------------------------------------------------------------------
  Write-Section '2/6 僵尸文件零残留检查'
  # ---------------------------------------------------------------------------
  $zombies = @(
    'packages/server/src/auth/channel-oauth.ts',
    'packages/server/src/resolver/adapters.ts',
    'packages/web/src/components/ChannelConnectModal.tsx',
    'packages/web/src/pages/HomeOverviewPage.tsx',
    'packages/web/src/pages/SelfMediaDataPage.tsx',
    'packages/web/src/pages/DiscoverMaterialsPage.tsx',
    'packages/web/src/pages/HotNewsPage.tsx',
    'packages/web/src/pages/MyTopicsPage.tsx'
  )
  $zombieFound = $false
  foreach ($zombie in $zombies) {
    $full = Join-Path $script:RepoRoot $zombie
    if (Test-Path $full) {
      Write-Host ('  仍存在：' + $zombie) -ForegroundColor Red
      $zombieFound = $true
    }
  }
  if ($zombieFound) {
    Write-Fail '僵尸文件未全部删除'
  } else {
    Write-Pass '8 个僵尸文件全部不存在'
  }
  foreach ($keep in @('packages/web/src/pages/PublishPage.tsx', 'packages/web/src/pages/CardsStudioPage.tsx')) {
    if (Test-Path (Join-Path $script:RepoRoot $keep)) {
      Write-Pass ('保留文件仍在：' + $keep)
    } else {
      Write-Fail ('误删保留文件：' + $keep)
    }
  }

  # ---------------------------------------------------------------------------
  Write-Section '3/6 麦田真实采集特征字符串检查'
  # ---------------------------------------------------------------------------
  $maitianRoot = Join-Path $script:RepoRoot 'packages/server/src/maitian'
  $features = @(
    '/x/web/index/stat',
    '/x/web/archives',
    '/web/api/media/user/info/',
    '__reactFiber',
    '/api/galaxy/creator/data/fans/overall_new',
    'data-impression',
    'wujie-app',
    'shadowRoot',
    'AppTabBar_Profile_Link'
  )
  if (-not (Test-Path $maitianRoot)) {
    Write-Fail 'packages/server/src/maitian 不存在'
  } else {
    $maitianText = (Get-ChildItem -Path $maitianRoot -Recurse -File -Include '*.ts' |
      Get-Content -Raw -Encoding UTF8) -join "`n"
    $missing = @()
    foreach ($feature in $features) {
      if ($maitianText.Contains($feature)) {
        Write-Pass ('特征存在：' + $feature)
      } else {
        Write-Host ('  缺失特征：' + $feature) -ForegroundColor Red
        $missing += $feature
      }
    }
    if ($missing.Count -gt 0) {
      Write-Fail ('麦田特征缺失 ' + $missing.Count + ' 项')
    }
  }

  # ---------------------------------------------------------------------------
  Write-Section '4/6 静态与类型门禁（typecheck + lint）'
  # ---------------------------------------------------------------------------
  [void](Invoke-Native 'pnpm' @('typecheck') 'pnpm typecheck')
  [void](Invoke-Native 'pnpm' @('lint') 'pnpm lint')

  # ---------------------------------------------------------------------------
  Write-Section '5/6 单元测试门禁（pnpm test）'
  # ---------------------------------------------------------------------------
  [void](Invoke-Native 'pnpm' @('test') 'pnpm test')

  # ---------------------------------------------------------------------------
  Write-Section '6/6 生产构建 + 实网热点冒烟'
  # ---------------------------------------------------------------------------
  if ($SkipBuild) {
    Write-Info '已按参数跳过 pnpm build'
  } else {
    [void](Invoke-Native 'pnpm' @('build') 'pnpm build')
  }
  if ($SkipLive) {
    Write-Info '已按参数跳过 pnpm verify:hotspots'
  } else {
    [void](Invoke-Native 'pnpm' @('verify:hotspots') 'pnpm verify:hotspots（12 源实网）')
  }

  # ---------------------------------------------------------------------------
  Write-Section '门禁汇总'
  # ---------------------------------------------------------------------------
  if ($script:Failures.Count -gt 0) {
    Write-Host ('失败项 ' + $script:Failures.Count + ' 个：') -ForegroundColor Red
    foreach ($failure in $script:Failures) {
      Write-Host ('  - ' + $failure) -ForegroundColor Red
    }
    exit 1
  }
  Write-Host 'v6.1 全部门禁通过。' -ForegroundColor Green
  exit 0
} finally {
  Pop-Location
}
