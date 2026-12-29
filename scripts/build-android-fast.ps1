# Windows ARM64 QA build. Run with -Profile release for the size-optimized library.
# -SkipFrontend reuses out/. -SkipRust reuses the selected profile's embedded
# frontend and library, so it also skips the frontend build.
[CmdletBinding()]
param(
    [ValidateSet('android-fast', 'release')]
    [string]$Profile = 'android-fast',
    [switch]$SkipFrontend,
    [switch]$SkipRust,
    [switch]$Install,
    [string]$Device,
    [string]$OutputDirectory = 'target\android-release'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'apps\readest-app'
$android = Join-Path $app 'src-tauri\gen\android'
$target = 'aarch64-linux-android'
$library = Join-Path $root "target\$target\$Profile\libreadestlib.so"
if (-not [IO.Path]::IsPathRooted($OutputDirectory)) {
    $OutputDirectory = Join-Path $root $OutputDirectory
}
$output = [IO.Path]::GetFullPath($OutputDirectory)
$version = (Get-Content -Raw -LiteralPath "$app\package.json" | ConvertFrom-Json).version
$apk = Join-Path $output "Readest_${version}_arm64-release-signed.apk"
$keystore = Join-Path $env:USERPROFILE '.android\readest-local.jks'
$total = [Diagnostics.Stopwatch]::StartNew()
$savedEnv = @{}

function Set-BuildEnvironment([string]$Name, $Value) {
    $savedEnv[$Name] = [Environment]::GetEnvironmentVariable($Name)
    [Environment]::SetEnvironmentVariable($Name, $(if ($null -eq $Value) { [NullString]::Value } else { [string]$Value }))
}

function Invoke-BuildStep([string]$Name, [scriptblock]$Action) {
    Write-Host "== $Name =="
    $timer = [Diagnostics.Stopwatch]::StartNew()
    try {
        & $Action
    } finally {
        Write-Host ('{0} elapsed {1:N3}s' -f $Name, $timer.Elapsed.TotalSeconds)
    }
}

function Invoke-BuildCommand([string]$Exe, [string[]]$Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Exe failed with exit code $LASTEXITCODE" }
}

Push-Location -LiteralPath $root
try {
    if (!$env:ANDROID_HOME) {
        $sdk = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
        Set-BuildEnvironment ANDROID_HOME $sdk
    }
    if (!$env:NDK_HOME) {
        Set-BuildEnvironment NDK_HOME "$env:ANDROID_HOME\ndk\28.2.13676358"
    }
    $tools = (Get-ChildItem -Directory -LiteralPath "$env:ANDROID_HOME\build-tools" |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
    if (!$env:READEST_KEYSTORE_PASSWORD) { throw 'Set READEST_KEYSTORE_PASSWORD for your local signing key.' }
    if (!$tools -or !(Test-Path -LiteralPath $keystore)) {
        throw "Check the SDK build-tools directory and signing key $keystore"
    }
    New-Item -ItemType Directory -Force -Path $output | Out-Null

    if (!$SkipFrontend -and !$SkipRust) {
        Invoke-BuildStep Frontend {
            Invoke-BuildCommand corepack.cmd @('pnpm', '--filter', '@readest/readest-app', 'run', 'build-tauri')
        }
    }

    if (!$SkipRust) {
        if (!(Test-Path -LiteralPath "$app\out\index.html")) { throw 'Build the frontend first.' }
        # A non-interactive shell can inherit cargo.exe on PATH without the
        # matching user environment for a relocated rustup installation.
        $cargoHome = Split-Path -Parent (Split-Path -Parent (Get-Command cargo.exe).Source)
        $rustupHome = Join-Path (Split-Path -Parent $cargoHome) 'rustup'
        if (!$env:CARGO_HOME -and (Test-Path -LiteralPath "$cargoHome\registry")) {
            Set-BuildEnvironment CARGO_HOME $cargoHome
        }
        if (!$env:RUSTUP_HOME -and (Test-Path -LiteralPath "$rustupHome\settings.toml")) {
            Set-BuildEnvironment RUSTUP_HOME $rustupHome
        }
        $bin = "$env:NDK_HOME\toolchains\llvm\prebuilt\windows-x86_64\bin"
        if (!(Test-Path -LiteralPath "$bin\clang.exe")) { throw "Missing NDK clang in $bin" }
        Set-BuildEnvironment CARGO_NET_GIT_FETCH_WITH_CLI true
        Set-BuildEnvironment CARGO_TARGET_DIR "$root\target"
        Set-BuildEnvironment CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER "$bin\clang.exe"
        Set-BuildEnvironment CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS '-C link-arg=--target=aarch64-linux-android26'
        Set-BuildEnvironment AR_aarch64_linux_android "$bin\llvm-ar.exe"
        Set-BuildEnvironment CC_aarch64_linux_android "$bin\aarch64-linux-android26-clang.cmd"
        Set-BuildEnvironment CXX_aarch64_linux_android "$bin\aarch64-linux-android26-clang++.cmd"
        Set-BuildEnvironment WRY_ANDROID_PACKAGE 'com.bilingify.readest'
        Set-BuildEnvironment WRY_ANDROID_LIBRARY 'readestlib'
        $generated = "$android\app\src\main\java\com\bilingify\readest\generated"
        New-Item -ItemType Directory -Force -Path $generated | Out-Null
        Set-BuildEnvironment WRY_ANDROID_KOTLIN_FILES_OUT_DIR $generated
        # The generated Gradle project already exists. Do not ask Tauri plugins
        # to rewrite its manifest during a direct Cargo build.
        Set-BuildEnvironment TAURI_ANDROID_PROJECT_PATH $null

        Invoke-BuildStep Rust {
            $before = [IO.File]::GetLastWriteTimeUtc($library)
            # The APK only consumes the JNI shared library. Keep the manifest's
            # other crate types for release builds and the other platforms.
            $options = if ($Profile -eq 'release') {
                @('build', '--release')
            } else {
                @('rustc', '--crate-type', 'cdylib', '--profile', $Profile)
            }
            $options += @('--manifest-path', 'apps/readest-app/src-tauri/Cargo.toml',
                '--lib', '--target', $target, '--features', 'tauri/custom-protocol',
                '--message-format=json-render-diagnostics')
            $artifact = & cargo.exe @options | Where-Object {
                $_ -match '"reason":"compiler-artifact"' -and $_ -match '"name":"readestlib"'
            } | ConvertFrom-Json
            if ($LASTEXITCODE -ne 0) { throw "Cargo failed with exit code $LASTEXITCODE" }
            if (!$artifact -or $artifact.filenames -notcontains $library) {
                throw "Cargo did not report the requested artifact $library"
            }
            $after = [IO.File]::GetLastWriteTimeUtc($library)
            if ($after -le $before) {
                if (!$artifact.fresh) { throw 'Rust library timestamp did not advance.' }
                Write-Host 'Cargo confirmed the library is up to date.'
            } else {
                Write-Host "Updated $library at $($after.ToString('o'))"
            }
        }
    }

    Invoke-BuildStep Copy {
        if ((Get-Item -LiteralPath $library).Length -eq 0) { throw "Empty library $library" }
        $jni = "$android\app\src\main\jniLibs\arm64-v8a"
        New-Item -ItemType Directory -Force -Path $jni | Out-Null
        Copy-Item -LiteralPath $library -Destination "$jni\libreadestlib.so" -Force
    }
    Invoke-BuildStep Gradle {
        $options = @('assembleArm64Release', '-x', 'rustBuildArm64Release')
        if ($Profile -eq 'android-fast') {
            # Skip the QA variant's lint entry point. Excluding individual
            # analyzers still builds lint models for every Android plugin.
            $options += @('-x', ':app:lintVitalArm64Release')
        }
        Push-Location -LiteralPath $android
        try { Invoke-BuildCommand '.\gradlew.bat' $options } finally { Pop-Location }
    }
    Invoke-BuildStep Sign {
        $unsigned = "$android\app\build\outputs\apk\arm64\release\app-arm64-release-unsigned.apk"
        $aligned = "$output\Readest_${version}_arm64-release-aligned.apk"
        Invoke-BuildCommand "$tools\zipalign.exe" @('-f', '-P', '16', '4', $unsigned, $aligned)
        Invoke-BuildCommand "$tools\apksigner.bat" @('sign', '--ks', $keystore, '--ks-pass',
            'env:READEST_KEYSTORE_PASSWORD', '--ks-key-alias', 'readest', '--out', $apk, $aligned)
        Invoke-BuildCommand "$tools\apksigner.bat" @('verify', $apk)
        Remove-Item -LiteralPath $aligned
        Write-Host $apk
    }
    if ($Install) {
        Invoke-BuildStep Install {
            $options = @()
            if ($Device) { $options += @('-s', $Device) }
            Invoke-BuildCommand "$env:ANDROID_HOME\platform-tools\adb.exe" ($options + @('install', '-r', $apk))
        }
    }
} finally {
    foreach ($name in $savedEnv.Keys) {
        $prev = $savedEnv[$name]
        [Environment]::SetEnvironmentVariable($name, $(if ($null -eq $prev) { [NullString]::Value } else { [string]$prev }))
    }
    Pop-Location
    Write-Host ('Total elapsed {0:N3}s' -f $total.Elapsed.TotalSeconds)
}
