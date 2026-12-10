# MediaDesk v6.0 终极反作弊与去 Electron 工程门禁脚本
$ErrorActionPreference = "Stop"

Write-Host "=== 1. 检查极简 2 包约束（仅允许 server 与 web） ==="
$pkgs = (Get-ChildItem -Directory packages | Select-Object -ExpandProperty Name | Sort-Object)
if (($pkgs -join ",") -ne "server,web") {
  throw "违背 v6.0 极简 2 包约束！当前 packages/: $($pkgs -join ', ')"
}

Write-Host "=== 2. 检查彻底去 Electron 与零原生 C++ / 重型浏览器依赖 ==="
$allPkgJson = (Get-Content package.json -Raw) + (Get-Content packages/server/package.json -Raw) + (Get-Content packages/web/package.json -Raw)
if ($allPkgJson -match '"(electron|electron-vite|electron-builder|better-sqlite3|canvas|sharp|puppeteer)"') {
  throw "检测到禁止保留或引入的依赖：$($Matches[1])"
}

Write-Host "=== 3. 扫描类型逃逸、危险执行、Electron 残留、验证码绕过与假数据 ==="
$srcFiles = Get-ChildItem -Recurse -File packages/server/src, packages/web/src -Include *.ts,*.tsx,*.css
$forbidden = @(
  @{ Name = "as any"; Pattern = '\bas\s+any\b' },
  @{ Name = "@ts-ignore"; Pattern = '@ts-ignore' },
  @{ Name = "@ts-expect-error"; Pattern = '@ts-expect-error' },
  @{ Name = "shell: true"; Pattern = 'shell\s*:\s*true' },
  @{ Name = "execSync"; Pattern = '\bexecSync\s*\(' },
  @{ Name = "Electron 残留引用"; Pattern = '(from\s+[''"]electron[''"]|window\.mediadesk|ipcRenderer|ipcMain|contextBridge|safeStorage)' },
  @{ Name = "生产假数据/敷衍提示"; Pattern = '(fixtureEngine|FixtureEngine|offlineDemo|mdesk_ping|本地副本未接入|敬请期待|用\s*CLI\s*创建)' },
  @{ Name = "竞品商业化残留"; Pattern = '(明日之星|laowangba|浙ICP备|订阅会员|邀请返利|消耗\s*\d+\s*积分)' },
  @{ Name = "禁止默认绑定公网 0.0.0.0"; Pattern = 'listen\([^)]*0\.0\.0\.0' }
)
foreach ($rule in $forbidden) {
  $hits = $srcFiles | Select-String -Pattern $rule.Pattern
  if ($hits) {
    $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
    throw "命中禁令规则：$($rule.Name)"
  }
}

Write-Host "=== 4. 检查前端隔离（web 禁止导入 Node 或 @mediadesk/server 运行时） ==="
$webFiles = Get-ChildItem -Recurse -File packages/web/src -Include *.ts,*.tsx
$leak = $webFiles | Select-String -Pattern 'from\s+[''"](node:|fs|path|child_process|@mediadesk/server)'
if ($leak) {
  $leak | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  throw "前端越权导入 Node/Server 模块！"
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

Write-Host "=== MediaDesk v6.0 ALL CHECKS PASSED ===" -ForegroundColor Green