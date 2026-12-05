param(
    [ValidateSet("debug", "release", "test")]
    [string]$Mode = "release",
    [switch]$SkipRust,
    [switch]$RerunTests,
    [string]$BuildDir = "E:\suji-android-build",
    [string]$KeystoreFile = "",
    [string]$KeystorePassword = "",
    [string]$KeyAlias = "",
    [string]$KeyPassword = ""
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

$env:RUSTUP_HOME = "E:\toolchain\rustup-home"
$env:CARGO_HOME = "E:\toolchain\cargo-home"
$env:JAVA_HOME = "E:\toolchain\jdk-extract\jdk-17.0.21+9"
$env:ANDROID_HOME = "E:\Android"
$env:ANDROID_NDK_HOME = "E:\Android\ndk\27.0.12077973"
$env:GRADLE_USER_HOME = "E:\toolchain\gradle-home"
$env:PATH = "$env:JAVA_HOME\bin;E:\toolchain\cargo-home\bin;E:\toolchain\rustup-home\toolchains\stable-x86_64-pc-windows-msvc\bin;$env:PATH"

if (-not [string]::IsNullOrWhiteSpace($KeystoreFile)) { $env:SUJI_KEYSTORE_FILE = (Resolve-Path $KeystoreFile).Path }
if (-not [string]::IsNullOrWhiteSpace($KeystorePassword)) { $env:SUJI_KEYSTORE_PASSWORD = $KeystorePassword }
if (-not [string]::IsNullOrWhiteSpace($KeyAlias)) { $env:SUJI_KEY_ALIAS = $KeyAlias }
if (-not [string]::IsNullOrWhiteSpace($KeyPassword)) { $env:SUJI_KEY_PASSWORD = $KeyPassword }

$soSrc = Join-Path $repoRoot "src-tauri\target\aarch64-linux-android\release\libsuji_android.so"
if (-not $SkipRust -and $Mode -ne "test") {
    Write-Host ">>> [1/3] Compiling Rust suji-android (aarch64-linux-android --release)..." -ForegroundColor Cyan
    $ndkBin = "$env:ANDROID_NDK_HOME\toolchains\llvm\prebuilt\windows-x86_64\bin"
    $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = "$ndkBin\aarch64-linux-android24-clang.cmd"
    $env:CC_aarch64_linux_android = "$ndkBin\aarch64-linux-android24-clang.cmd"
    $env:AR_aarch64_linux_android = "$ndkBin\llvm-ar.exe"
    Push-Location (Join-Path $repoRoot "src-tauri")
    try {
        cargo build -p suji-android --target aarch64-linux-android --release
        if ($LASTEXITCODE -ne 0) { throw "cargo build suji-android failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

Write-Host ">>> [2/3] Syncing android-native sources to ASCII build mirror ($BuildDir)..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null
$srcAndroid = Join-Path $repoRoot "android-native"
robocopy $srcAndroid $BuildDir /MIR /XD .gradle build app\build .idea jniLibs assets\fonts /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with code $LASTEXITCODE" }

# Stage compiled Rust .so & bundled HarmonyOS Sans font into ASCII build mirror
if (Test-Path $soSrc) {
    $jniDst = Join-Path $BuildDir "app\src\main\jniLibs\arm64-v8a"
    New-Item -ItemType Directory -Force -Path $jniDst | Out-Null
    Copy-Item $soSrc (Join-Path $jniDst "libsuji_android.so") -Force
}

$fontSrc = Join-Path $repoRoot "src\assets\fonts\HarmonyOS_Sans_SC.ttf"
if (Test-Path $fontSrc) {
    $fontDst = Join-Path $BuildDir "app\src\main\assets\fonts"
    New-Item -ItemType Directory -Force -Path $fontDst | Out-Null
    $fontTarget = Join-Path $fontDst "HarmonyOS_Sans_SC.ttf"
    if (-not (Test-Path $fontTarget) -or ((Get-Item $fontTarget).Length -ne (Get-Item $fontSrc).Length)) {
        Copy-Item $fontSrc $fontTarget -Force
    }
}

Write-Host ">>> [3/3] Running Gradle ($Mode)..." -ForegroundColor Cyan
Push-Location $BuildDir
try {
    $task = switch ($Mode) {
        "debug" { ":app:assembleDebug" }
        "release" { ":app:assembleRelease" }
        "test" { ":app:testDebugUnitTest" }
    }
    $gradleArgs = @($task, "--console=plain")
    if ($Mode -eq "test" -and $RerunTests) {
        $gradleArgs += "--rerun-tasks"
    }
    & .\gradlew.bat @gradleArgs
    if ($LASTEXITCODE -ne 0) { throw "Gradle $task failed ($LASTEXITCODE)" }
} finally {
    Pop-Location
}

if ($Mode -eq "release") {
    $apk = Join-Path $BuildDir "app\build\outputs\apk\release\app-release.apk"
    if (Test-Path $apk) {
        $item = Get-Item $apk
        $sha = (Get-FileHash -Path $apk -Algorithm SHA256).Hash
        Write-Host "APK_READY: $apk ($([math]::Round($item.Length / 1MB, 2)) MB, $($item.Length) bytes)" -ForegroundColor Green
        Write-Host "APK_SHA256: $sha" -ForegroundColor Green
        $apksigner = Get-ChildItem -Path "$env:ANDROID_HOME\build-tools" -Recurse -Filter "apksigner.bat" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
        if ($apksigner) {
            & $apksigner.FullName verify --print-certs $apk
            if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed ($LASTEXITCODE)" }
        }
    }
} elseif ($Mode -eq "debug") {
    $apk = Join-Path $BuildDir "app\build\outputs\apk\debug\app-debug.apk"
    if (Test-Path $apk) {
        Write-Host "APK_READY: $apk ($([math]::Round((Get-Item $apk).Length / 1MB, 2)) MB)" -ForegroundColor Green
    }
}
