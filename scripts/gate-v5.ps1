# MediaDesk v5.0 终极反作弊与工程质量门禁脚本
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "=== 1. 检查极简 2 包单仓约束 ==="
$pkgs = (Get-ChildItem -Directory packages | Select-Object -ExpandProperty Name | Sort-Object)
if (($pkgs -join ",") -ne "desktop,engine") {
  throw "违背极简 2 包约束！当前 packages/: $($pkgs -join ', ')"
}

Write-Host "=== 2. 扫描类型逃逸、危险执行、竞品残留、自动化越权与假功能 ==="
$srcFiles = Get-ChildItem -Recurse -File packages/engine/src, packages/desktop/src -Include *.ts,*.tsx,*.css
$forbidden = @(
  @{ Name = "as any"; Pattern = '\bas\s+any\b' },
  @{ Name = "@ts-ignore"; Pattern = '@ts-ignore' },
  @{ Name = "@ts-expect-error"; Pattern = '@ts-expect-error' },
  @{ Name = "shell: true"; Pattern = 'shell\s*:\s*true' },
  @{ Name = "execSync"; Pattern = '\bexecSync\s*\(' },
  @{ Name = "禁止启用 webviewTag 或向后台注入脚本"; Pattern = '(webviewTag\s*:\s*true|executeJavaScript\s*\()' },
  @{ Name = "生产假数据/敷衍提示"; Pattern = '(fixtureEngine|FixtureEngine|offlineDemo|mdesk_ping|本地副本未接入|本地演示不会真的|需要联网，本地|敬请期待|待\s*PUB2|用\s*CLI\s*创建)' },
  @{ Name = "竞品品牌与商业化收费壳残留"; Pattern = '(明日之星|laowangba|浙ICP备|凹印艾恩际|订阅会员|邀请返利|消耗\s*\d+\s*积分)' },
  @{ Name = "违禁火焰动效/浮夸样式"; Pattern = '(nav-bubble-fire|cb-tab-flame|msf-flame-canvas|animate-pulse)' },
  @{ Name = "本地 MCP 禁止绑定公网 0.0.0.0"; Pattern = 'listen\([^)]*0\.0\.0\.0' }
)
foreach ($rule in $forbidden) {
  $hits = $srcFiles | Select-String -Pattern $rule.Pattern
  if ($hits) {
    $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
    throw "命中禁令规则：$($rule.Name)"
  }
}

Write-Host "=== 3. 检查渲染进程隔离 ==="
$rendererFiles = Get-ChildItem -Recurse -File packages/desktop/src/renderer -Include *.ts,*.tsx
$leak = $rendererFiles | Select-String -Pattern 'from\s+[''"](node:|fs|path|child_process|electron|@mediadesk/engine)'
if ($leak) {
  $leak | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  throw "渲染进程越权导入主进程/Node/Engine！"
}

Write-Host "=== 4. 检查零原生 C++ 新增依赖 ==="
$pkgJson = (Get-Content packages/engine/package.json -Raw) + (Get-Content packages/desktop/package.json -Raw)
if ($pkgJson -match '"(better-sqlite3|canvas|sharp|puppeteer)"') {
  throw "禁止引入需本地 C++ 编译或超重依赖：$($Matches[1])"
}

Write-Host "=== 5. 自动化工程门禁 ==="
pnpm format:check
if ($LASTEXITCODE -ne 0) { throw "format:check 失败" }
pnpm typecheck
if ($LASTEXITCODE -ne 0) { throw "typecheck 失败" }
pnpm lint
if ($LASTEXITCODE -ne 0) { throw "lint 失败" }
pnpm test
if ($LASTEXITCODE -ne 0) { throw "test 失败" }
pnpm build
if ($LASTEXITCODE -ne 0) { throw "build 失败" }

Write-Host "=== MediaDesk v5.0 ALL CHECKS PASSED ===" -ForegroundColor Green
