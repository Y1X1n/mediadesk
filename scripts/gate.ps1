# MediaDesk v4.0 反作弊与质量门禁自检脚本
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "=== 1. 检查工作区包数量（仅允许 engine 与 desktop） ==="
$pkgs = (Get-ChildItem -Directory packages | Select-Object -ExpandProperty Name | Sort-Object)
if (($pkgs -join ",") -ne "desktop,engine") {
  throw "违背极简 2 包约束！当前 packages/: $($pkgs -join ', ')"
}

Write-Host "=== 2. 扫描类型逃逸与危险执行 ==="
$srcFiles = Get-ChildItem -Recurse -File packages/engine/src, packages/desktop/src -Include *.ts,*.tsx
$forbiddenPatterns = @(
  @{ Name = "as any"; Pattern = '\bas\s+any\b' },
  @{ Name = "@ts-ignore"; Pattern = '@ts-ignore' },
  @{ Name = "@ts-expect-error"; Pattern = '@ts-expect-error' },
  @{ Name = "shell: true"; Pattern = 'shell\s*:\s*true' },
  @{ Name = "execSync"; Pattern = '\bexecSync\s*\(' },
  @{ Name = "fixture/mock 生产残留"; Pattern = '(fixtureEngine|FixtureEngine|offlineDemo|mdesk_ping|待\s*PUB2|在\s*CLI\s*中|用\s*CLI\s*创建)' },
  @{ Name = "AI-Slop 样式违禁词"; Pattern = '(animate-pulse|linear-gradient\s*\([^)]*(purple|violet|#8b5cf6|#a855f7|#ec4899))' }
)
foreach ($rule in $forbiddenPatterns) {
  $hits = $srcFiles | Select-String -Pattern $rule.Pattern
  if ($hits) {
    $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
    throw "命中禁令规则：$($rule.Name)"
  }
}

Write-Host "=== 3. 检查渲染进程隔离（禁止直引 Node 或 @mediadesk/engine） ==="
$rendererFiles = Get-ChildItem -Recurse -File packages/desktop/src/renderer -Include *.ts,*.tsx
$rendererLeak = $rendererFiles | Select-String -Pattern 'from\s+[''"](node:|fs|path|child_process|electron|@mediadesk/engine)'
if ($rendererLeak) {
  $rendererLeak | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  throw "渲染进程越权导入主进程/Node 模块！"
}

Write-Host "=== 4. 自动化工程门禁 ==="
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

Write-Host "=== ALL CHECKS PASSED ===" -ForegroundColor Green
