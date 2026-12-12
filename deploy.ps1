<#
  deploy.ps1 — ビルド → GAS結合(bundle.gs) → clasp push → clasp deploy を一括実行する。

  Usage: .\deploy.ps1 [-Stage <bundle|push|deploy>] [-Test] [-Open] [-Copy <bundle|manifest>]
                      [-ForcePush] [-WhatIf] [-Readable] [-ForceInstall] [-h|--help]

  前提（ユーザー作業・このスクリプトの対象外）:
    - `npx @google/clasp login` でログイン済みであること（-Stage bundle のみの場合は不要）。
    - リポジトリ直下に `.clasp.json`（{"scriptId":"...","rootDir":"dist"}）が作成済みであること。

  実行例:
    .\deploy.ps1                          # ビルド → push → deploy（既定: -Stage deploy）
    .\deploy.ps1 -Stage bundle            # dist 生成まで（clasp 不要）
    .\deploy.ps1 -Stage push -Test        # テスト後に push まで（/dev URL で動作確認する時はこれで十分）
    .\deploy.ps1 -Stage bundle -Copy bundle
    .\deploy.ps1 -Stage push -WhatIf      # ドライラン
    .\deploy.ps1 --help
#>

[CmdletBinding(PositionalBinding=$false)]
param(
    [Parameter()][ValidateSet("bundle", "push", "deploy")]
    [string]$Stage = "deploy",
    [Parameter()][ValidateSet("bundle", "manifest")]
    [string]$Copy = "",
    [Parameter()][switch]$Test,
    [Parameter()][switch]$Open,
    [Parameter()][switch]$ForcePush,
    [Parameter()][switch]$WhatIf,
    [Parameter()][switch]$Readable,
    [Parameter()][switch]$ForceInstall,
    [Parameter()][Alias("h")][switch]$Help,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ExtraArgs
)

$ErrorActionPreference = "Stop"

function Show-Help {
    @"
Usage: .\deploy.ps1 [options]

Options:
  -Stage <bundle|push|deploy>
                 どこまで進めるかを指定します（既定: deploy）。
                 bundle = ビルド＆dist生成のみ（clasp 不要・ログイン不要）。
                 push   = bundle ＋ clasp push（/dev URL = HEAD デプロイには push だけで反映されます）。
                 deploy = push ＋ clasp deploy（本番URLの更新）。
  -Test          先にビルドの npm test を実行し、失敗したら中止します。
  -Open          dist フォルダをエクスプローラーで開きます（bundle のとき）。
  -Copy <bundle|manifest>
                 指定したファイルの内容をクリップボードへコピーします（貼り付け作業用。bundle のとき）。
  -ForcePush     clasp push に --force を付けます（マニフェスト上書きの確認を自動承認）。
  -WhatIf        実行内容を表示するだけで、ファイル変更・外部コマンドの実行は行いません。
  -Readable      読みやすいビルド: minify=off / sourcemap=inline で出力（ADB_READABLE=1）。
                 DevTools の Sources タブで元の JSX がそのまま読めます。
  -ForceInstall  依存に変化が無くても npm install を強制実行します。
                 （既定は package-lock.json のハッシュが変わった時のみ install）
  -h, -Help, --help
                 このヘルプを表示します。

例:
  .\deploy.ps1                          ビルド → push → deploy
  .\deploy.ps1 -Stage bundle -Test      テスト後に dist のみ生成
  .\deploy.ps1 -Stage push -Readable    読みやすいビルドで push まで
  .\deploy.ps1 -Stage deploy -WhatIf    ドライラン
"@
}

if ($Help -or ($ExtraArgs -contains "--help")) {
    Show-Help
    exit 0
}

if ($ExtraArgs) {
    Write-Host "不明な引数です: $($ExtraArgs -join ' ')" -ForegroundColor Red
    Show-Help
    exit 1
}

if ($Stage -ne "bundle" -and ($Copy -ne "" -or $Open)) {
    Write-Host "[警告] -Copy / -Open は -Stage bundle 用です。-Stage $Stage では無視します" -ForegroundColor Yellow
}

$root = $PSScriptRoot
$distDir = Join-Path $root "dist"
$gasDir = Join-Path $root "gas"
$builderDir = Join-Path $root "builder"
$deploymentFile = Join-Path $root ".gas-deployment.json"
$startTime = Get-Date

# --- -WhatIf: 実行内容を表示するだけ ---
if ($WhatIf) {
    Write-Host "[WhatIf] ドライラン（ファイル変更・外部コマンドの実行は一切行いません）" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "実行予定（-Stage $Stage）:" -ForegroundColor Cyan
    $n = 1
    if ($Test) { Write-Host "  $n. builder で npm test を実行（失敗したら中止）"; $n++ }
    Write-Host "  $n. builder の npm install（依存ハッシュが変わった時のみ。-ForceInstall で強制）"; $n++
    Write-Host "  $n. builder を npm run build$(if ($Readable) { '（Readable: minify=off / sourcemap=inline）' })"; $n++
    $names = (Get-ChildItem -Path $gasDir -Filter "*.gs" | Sort-Object Name | ForEach-Object { $_.Name }) -join ", "
    Write-Host "  $n. 次のファイルをこの順に連結して dist/bundle.gs を生成: $names"; $n++
    Write-Host "  $n. gas/appsscript.json を dist/ へコピー"; $n++
    if ($Stage -eq "bundle") {
        if ($Copy -ne "") { Write-Host "  $n. $Copy の内容をクリップボードへコピー"; $n++ }
        if ($Open) { Write-Host "  $n. dist フォルダをエクスプローラーで開く"; $n++ }
    } else {
        Write-Host "  $n. clasp push$(if ($ForcePush) { ' --force' }) を実行"; $n++
        if ($Stage -eq "deploy") { Write-Host "  $n. clasp deploy を実行（.gas-deployment.json があれば同一URLを更新）"; $n++ }
    }
    exit 0
}

if ($Stage -eq "bundle") {
    Write-Host "==> Stage=bundle: ビルド＆dist生成のみ実行します（clasp不要）" -ForegroundColor Cyan
} elseif ($Stage -eq "push") {
    Write-Host "==> Stage=push: clasp push まで実行します（deploy はスキップ）" -ForegroundColor Cyan
} else {
    Write-Host "==> デプロイを開始します（ビルド → push → deploy）" -ForegroundColor Cyan
}

# --- 0. テスト（-Test 指定時） ---
if ($Test) {
    Write-Host "==> [テスト] npm test を実行中..." -ForegroundColor Yellow
    Push-Location $builderDir
    try {
        if (-not (Test-Path "node_modules")) {
            npm install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { Write-Host "npm install に失敗しました" -ForegroundColor Red; exit 1 }
        }
        npm test
        $testExit = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($testExit -ne 0) {
        Write-Host "[NG] テストに失敗したため中止しました" -ForegroundColor Red
        exit 1
    }
    Write-Host "[OK] テスト成功" -ForegroundColor Green
}

# --- 1. npm install（package-lock.json のハッシュが変わった時のみ） ---
Push-Location $builderDir
try {
    $depsHashFile = Join-Path "node_modules" ".adb-deps-hash"
    $lockFile = "package.json"
    if (Test-Path "package-lock.json") { $lockFile = "package-lock.json" }
    $currentDepsHash = (Get-FileHash $lockFile -Algorithm SHA256).Hash
    $needInstall = $true
    if ((-not $ForceInstall) -and (Test-Path "node_modules") -and (Test-Path $depsHashFile)) {
        $storedHash = Get-Content $depsHashFile -Raw -ErrorAction SilentlyContinue
        if ($storedHash) { $storedHash = $storedHash.Trim() }
        if ($storedHash -eq $currentDepsHash) { $needInstall = $false }
    }
    if ($needInstall) {
        $installReason = "依存ハッシュ変化"
        if ($ForceInstall) { $installReason = "-ForceInstall 指定" }
        elseif (-not (Test-Path "node_modules")) { $installReason = "node_modules なし" }
        elseif (-not (Test-Path $depsHashFile)) { $installReason = "ハッシュ記録なし" }
        Write-Host "==> npm install を実行します（$installReason）" -ForegroundColor Cyan
        npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm install に失敗しました" }
        Set-Content -Path $depsHashFile -Value $currentDepsHash -NoNewline -Encoding ascii
    } else {
        Write-Host "==> npm install はスキップします（依存に変化なし。強制する場合は -ForceInstall）" -ForegroundColor DarkGray
    }

    # --- 2. builder をビルド ---
    if ($Readable) {
        $env:ADB_READABLE = "1"
        Write-Host "==> Readable モード: minify=off / sourcemap=inline でビルドします" -ForegroundColor Cyan
    }
    Write-Host "==> builder をビルドします (npm run build)" -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build に失敗しました" }
} finally {
    Remove-Item Env:ADB_READABLE -ErrorAction SilentlyContinue
    Pop-Location
}

# --- 3. gas/*.gs を bundle.gs に結合して dist へ出力、appsscript.json をコピー ---
Write-Host "==> gas/*.gs を dist/bundle.gs に結合します" -ForegroundColor Cyan
$gsFiles = Get-ChildItem -Path $gasDir -Filter "*.gs" | Sort-Object Name
$bundlePath = Join-Path $distDir "bundle.gs"
# 既存の個別 .gs を dist から削除（古いファイルが clasp push されないよう）
Get-ChildItem -Path $distDir -Filter "*.gs" | Remove-Item -Force
$bundleLines = foreach ($f in $gsFiles) {
    "// ===== $($f.Name) ====="
    Get-Content $f.FullName -Raw -Encoding utf8
    ""
}
$bundleLines -join "`n" | Set-Content -Path $bundlePath -Encoding utf8
Write-Host "  結合: $($gsFiles.Name -join ', ') → bundle.gs ($($gsFiles.Count) ファイル)" -ForegroundColor DarkGray
Copy-Item -Path (Join-Path $gasDir "appsscript.json") -Destination $distDir -Force

if ($Stage -eq "bundle") {
    if ($Copy -ne "") {
        $copyPath = if ($Copy -eq "bundle") { $bundlePath } else { Join-Path $distDir "appsscript.json" }
        Set-Clipboard -Value (Get-Content $copyPath -Raw -Encoding utf8)
        Write-Host "[OK] $Copy ($copyPath) の内容をクリップボードへコピーしました" -ForegroundColor Green
    }
    if ($Open) { Start-Process explorer.exe $distDir }
    $elapsed = [math]::Round(((Get-Date) - $startTime).TotalSeconds, 1)
    Write-Host ""
    Write-Host "Stage=bundle: dist の生成が完了しました（clasp push/deploy はスキップ） [$elapsed 秒]" -ForegroundColor Green
    exit 0
}

# --- 4. clasp push ---
$pushArgs = @("push"); if ($ForcePush) { $pushArgs += "--force" }
Write-Host "==> clasp $($pushArgs -join ' ') を実行します" -ForegroundColor Cyan
$pushOutput = npx --yes @google/clasp @pushArgs 2>&1 | Out-String
$pushExit = $LASTEXITCODE
Write-Host $pushOutput
if ($pushExit -eq 0 -and $pushOutput -match "Skipping push") {
    Write-Host "clasp push がスキップされました（appsscript.json の上書き確認）。-ForcePush を付けて再実行してください" -ForegroundColor Red
    exit 1
}
$LASTEXITCODE = $pushExit
if ($LASTEXITCODE -ne 0) {
    Write-Host "clasp push に失敗しました" -ForegroundColor Red
    exit 1
}

if ($Stage -eq "push") {
    $elapsed = [math]::Round(((Get-Date) - $startTime).TotalSeconds, 1)
    Write-Host ""
    Write-Host "Stage=push: clasp push まで完了しました（deploy はスキップ） [$elapsed 秒]" -ForegroundColor Green
    Write-Host "/dev URL（HEADデプロイ）には反映済みです。本番URLの更新は-Stage deploy（既定）で再実行してください。" -ForegroundColor Yellow
    exit 0
}

# --- 5. clasp deploy ---
Write-Host "==> clasp deploy を実行します" -ForegroundColor Cyan
if (Test-Path $deploymentFile) {
    $deployment = Get-Content $deploymentFile -Raw | ConvertFrom-Json
    $deploymentId = $deployment.deploymentId
    Write-Host "既存デプロイ ($deploymentId) を更新します（同一URLを維持）" -ForegroundColor Yellow
    $deployOutput = npx --yes @google/clasp deploy -i $deploymentId
    if ($LASTEXITCODE -ne 0) {
        Write-Host "clasp deploy に失敗しました" -ForegroundColor Red
        $deployOutput
        exit 1
    }
} else {
    Write-Host "デプロイ記録が無いため新規デプロイを作成します" -ForegroundColor Yellow
    $deployOutput = npx --yes @google/clasp deploy
    if ($LASTEXITCODE -ne 0) {
        Write-Host "clasp deploy に失敗しました" -ForegroundColor Red
        $deployOutput
        exit 1
    }
    # 出力例: "- <deploymentId> @<n>."（clasp 2）/ "Deployed <deploymentId> @<n>"（clasp 3）から deploymentId を抜き出して保存する。
    $match = $deployOutput | Select-String -Pattern "(?:^-|Deployed)\s+(\S+)\s+@\d"
    if ($match) {
        $newId = $match.Matches[0].Groups[1].Value
        [PSCustomObject]@{ deploymentId = $newId } | ConvertTo-Json | Set-Content -Path $deploymentFile -Encoding utf8
        Write-Host "新規デプロイID ($newId) を .gas-deployment.json に保存しました" -ForegroundColor Yellow
    } else {
        Write-Host "deploymentId を出力から抽出できませんでした。手動で .gas-deployment.json を作成してください。" -ForegroundColor Red
    }
}

Write-Host ""
Write-Host "==> デプロイ結果" -ForegroundColor Cyan
$deployOutput

$elapsed = [math]::Round(((Get-Date) - $startTime).TotalSeconds, 1)
Write-Host ""
Write-Host "完了しました。 [$elapsed 秒]" -ForegroundColor Green
