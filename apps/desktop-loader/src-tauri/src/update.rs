use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use rsa::pkcs1v15::{Signature, VerifyingKey};
use rsa::pkcs8::DecodePublicKey;
use rsa::signature::Verifier;
use rsa::RsaPublicKey;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_UPDATE_SIZE: u64 = 512 * 1024 * 1024;
const UPDATE_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const EMBEDDED_UPDATE_PUBLIC_KEY: Option<&str> = option_env!("LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM");
const USER_INSTALL_REGISTRY_KEY: &str = r"Software\lumatl\LumaTL Loader";
const USER_INSTALL_DIRECTORY: &str = "LumaTL Loader";
const USER_INSTALL_EXECUTABLE: &str = "lumatl-loader.exe";

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct LoaderUpdateManifest {
    pub channel: String,
    pub version: String,
    pub min_supported_version: String,
    pub download_url: String,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_signature: Option<String>,
    pub signature: String,
}

#[derive(Debug, Deserialize)]
struct LoaderUpdateEnvelope {
    #[allow(dead_code)]
    current_version: String,
    update: Option<LoaderUpdateManifest>,
}

#[derive(Clone, Debug, Serialize)]
pub struct LoaderUpdateCheck {
    pub current_version: String,
    pub update: Option<LoaderUpdateManifest>,
    pub automatic_install_blocked: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct DownloadedLoaderUpdate {
    pub path: String,
    pub version: String,
    pub sha256: String,
}

fn canonical_json(manifest: &LoaderUpdateManifest) -> String {
    let mut fields = vec![
        format!(
            "\"channel\":{}",
            serde_json::to_string(&manifest.channel).expect("strings are serializable")
        ),
        format!(
            "\"download_url\":{}",
            serde_json::to_string(&manifest.download_url).expect("strings are serializable")
        ),
        format!(
            "\"min_supported_version\":{}",
            serde_json::to_string(&manifest.min_supported_version)
                .expect("strings are serializable")
        ),
    ];
    if let Some(published_at) = &manifest.published_at {
        fields.push(format!(
            "\"published_at\":{}",
            serde_json::to_string(published_at).expect("strings are serializable")
        ));
    }
    if let Some(summary) = &manifest.release_summary {
        fields.push(format!(
            "\"release_summary\":{}",
            serde_json::to_string(summary).expect("strings are serializable")
        ));
    }
    if let Some(notes) = &manifest.release_notes {
        fields.push(format!(
            "\"release_notes\":{}",
            serde_json::to_string(notes).expect("strings are serializable")
        ));
    }
    fields.push(format!(
        "\"sha256\":{}",
        serde_json::to_string(&manifest.sha256).expect("strings are serializable")
    ));
    fields.push(format!(
        "\"version\":{}",
        serde_json::to_string(&manifest.version).expect("strings are serializable")
    ));
    // Keep property order aligned with the canonical signer in package-builder.
    fields.sort_by(|left, right| {
        let left_key = left.split(':').next().unwrap_or_default();
        let right_key = right.split(':').next().unwrap_or_default();
        left_key.cmp(right_key)
    });
    format!("{{{}}}", fields.join(","))
}

fn legacy_canonical_json(manifest: &LoaderUpdateManifest) -> String {
    format!(
        "{{\"channel\":{},\"download_url\":{},\"min_supported_version\":{},\"sha256\":{},\"version\":{}}}",
        serde_json::to_string(&manifest.channel).expect("strings are serializable"),
        serde_json::to_string(&manifest.download_url).expect("strings are serializable"),
        serde_json::to_string(&manifest.min_supported_version)
            .expect("strings are serializable"),
        serde_json::to_string(&manifest.sha256).expect("strings are serializable"),
        serde_json::to_string(&manifest.version).expect("strings are serializable"),
    )
}

fn parse_public_key(value: &str) -> Result<RsaPublicKey, String> {
    if value.contains("BEGIN PUBLIC KEY") {
        return RsaPublicKey::from_public_key_pem(value)
            .map_err(|_| "loader update public key is invalid".to_string());
    }
    let decoded = STANDARD
        .decode(value)
        .map_err(|_| "loader update public key encoding is invalid".to_string())?;
    let pem = String::from_utf8(decoded)
        .map_err(|_| "loader update public key is not valid UTF-8".to_string())?;
    RsaPublicKey::from_public_key_pem(&pem)
        .map_err(|_| "loader update public key is invalid".to_string())
}

pub fn verify_manifest_signature(
    manifest: &LoaderUpdateManifest,
    public_key: &str,
) -> Result<(), String> {
    let key = parse_public_key(public_key)?;
    let verifier = VerifyingKey::<Sha256>::new(key);
    let verify = |value: &str, payload: &str| -> Result<(), String> {
        let signature_bytes = STANDARD
            .decode(value)
            .map_err(|_| "loader update signature encoding is invalid".to_string())?;
        let signature = Signature::try_from(signature_bytes.as_slice())
            .map_err(|_| "loader update signature is invalid".to_string())?;
        verifier
            .verify(payload.as_bytes(), &signature)
            .map_err(|_| "loader update signature verification failed".to_string())
    };
    verify(&manifest.signature, &legacy_canonical_json(manifest))?;
    let has_release_metadata = manifest.published_at.is_some()
        || manifest.release_summary.is_some()
        || manifest.release_notes.is_some();
    if let Some(release_signature) = &manifest.release_signature {
        verify(release_signature, &canonical_json(manifest))?;
    } else if has_release_metadata {
        return Err("loader update release notes are not signed".to_string());
    }
    Ok(())
}

fn embedded_public_key() -> Result<&'static str, String> {
    EMBEDDED_UPDATE_PUBLIC_KEY
        .ok_or_else(|| "loader update public key is not embedded in this build".to_string())
}

fn is_allowed_http_url(url: &str, allow_loopback_http: bool) -> bool {
    if url.contains(['\r', '\n']) {
        return false;
    }
    if url.starts_with("https://") {
        return true;
    }
    if !allow_loopback_http || !url.starts_with("http://") {
        return false;
    }
    let authority = url[7..].split('/').next().unwrap_or_default();
    let host = authority
        .rsplit_once(':')
        .map(|(host, _port)| host)
        .unwrap_or(authority)
        .trim_matches(['[', ']']);
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

fn validate_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn parse_version(value: &str) -> Result<Vec<u64>, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("loader update version is empty".to_string());
    }
    trimmed
        .split('.')
        .map(|component| {
            if component.is_empty() {
                return Err("loader update version is invalid".to_string());
            }
            component
                .parse::<u64>()
                .map_err(|_| "loader update version is invalid".to_string())
        })
        .collect()
}

fn version_is_newer(candidate: &str, current: &str) -> Result<bool, String> {
    let mut left = parse_version(candidate)?;
    let mut right = parse_version(current)?;
    let length = left.len().max(right.len());
    left.resize(length, 0);
    right.resize(length, 0);
    Ok(left > right)
}

fn version_is_at_least(candidate: &str, minimum: &str) -> Result<bool, String> {
    let mut left = parse_version(candidate)?;
    let mut right = parse_version(minimum)?;
    let length = left.len().max(right.len());
    left.resize(length, 0);
    right.resize(length, 0);
    Ok(left >= right)
}

fn validate_manifest(manifest: &LoaderUpdateManifest, current_version: &str) -> Result<(), String> {
    if manifest.channel != "stable" && manifest.channel != "beta" {
        return Err("loader update channel is invalid".to_string());
    }
    if !is_allowed_http_url(&manifest.download_url, cfg!(debug_assertions)) {
        return Err("loader update URL must use HTTPS".to_string());
    }
    if !validate_sha256(&manifest.sha256) {
        return Err("loader update SHA-256 is invalid".to_string());
    }
    let extension = manifest
        .download_url
        .split(['?', '#'])
        .next()
        .and_then(|url| url.rsplit('/').next())
        .and_then(|name| name.rsplit('.').next())
        .map(|value| value.to_ascii_lowercase());
    if !matches!(extension.as_deref(), Some("exe")) {
        return Err("loader update must be a per-user NSIS installer".to_string());
    }
    if !version_is_at_least(current_version, &manifest.min_supported_version)? {
        return Err("installed loader is too old for this update".to_string());
    }
    if !version_is_newer(&manifest.version, current_version)? {
        return Err("loader update is not newer than the installed version".to_string());
    }
    Ok(())
}

fn fetch_update_manifest(api_base_url: &str) -> Result<LoaderUpdateCheck, String> {
    let api_base_url = api_base_url.trim_end_matches('/');
    if !is_allowed_http_url(api_base_url, cfg!(debug_assertions)) {
        return Err("loader update API URL must use HTTPS".to_string());
    }
    let envelope = ureq::get(&format!("{api_base_url}/updates/loader"))
        .timeout(UPDATE_REQUEST_TIMEOUT)
        .call()
        .map_err(|error| format!("could not check loader updates: {error}"))?
        .into_json::<LoaderUpdateEnvelope>()
        .map_err(|error| format!("could not decode loader update manifest: {error}"))?;
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let Some(manifest) = envelope.update else {
        return Ok(LoaderUpdateCheck {
            current_version,
            update: None,
            automatic_install_blocked: false,
        });
    };
    verify_manifest_signature(&manifest, embedded_public_key()?)?;
    if !version_is_newer(&manifest.version, &current_version)? {
        return Ok(LoaderUpdateCheck {
            current_version,
            update: None,
            automatic_install_blocked: false,
        });
    }
    validate_manifest(&manifest, &current_version)?;
    Ok(LoaderUpdateCheck {
        current_version,
        automatic_install_blocked: automatic_install_blocked(&manifest.version),
        update: Some(manifest),
    })
}

fn automatic_install_blocked(version: &str) -> bool {
    #[cfg(windows)]
    {
        let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") else {
            return false;
        };
        let marker = auto_install_blocked_marker_path(Path::new(&local_app_data));
        return fs::read_to_string(marker)
            .map(|value| value.trim() == version)
            .unwrap_or(false);
    }
    #[cfg(not(windows))]
    {
        let _ = version;
        false
    }
}

fn auto_install_blocked_marker_path(local_app_data: &Path) -> PathBuf {
    local_app_data
        .join("LumaTL")
        .join("updates")
        .join("auto-install-blocked-version")
}

fn active_user_install_marker_path(local_app_data: &Path) -> PathBuf {
    local_app_data
        .join("LumaTL")
        .join("updates")
        .join("active-install.json")
}

#[derive(Debug, Deserialize)]
struct ActiveUserInstall {
    launcher_path: PathBuf,
    version: String,
}

fn preferred_user_launcher_target(
    local_app_data: &Path,
    current_executable: &Path,
    current_version: &str,
) -> Option<PathBuf> {
    let marker_text = fs::read_to_string(active_user_install_marker_path(local_app_data)).ok()?;
    let marker_text = marker_text.trim_start_matches('\u{feff}');
    let marker: ActiveUserInstall = serde_json::from_str(marker_text).ok()?;
    if !version_is_at_least(&marker.version, current_version).ok()? {
        return None;
    }
    if marker.launcher_path.file_name()?.to_string_lossy() != USER_INSTALL_EXECUTABLE {
        return None;
    }
    let canonical_local_app_data = local_app_data.canonicalize().ok()?;
    let canonical_launcher = marker.launcher_path.canonicalize().ok()?;
    if !canonical_launcher.starts_with(canonical_local_app_data) {
        return None;
    }
    let canonical_current = current_executable.canonicalize().ok()?;
    if canonical_launcher == canonical_current {
        return None;
    }
    Some(canonical_launcher)
}

#[cfg(windows)]
pub fn preferred_user_launcher_for_current_process() -> Option<PathBuf> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")?;
    preferred_user_launcher_target(
        Path::new(&local_app_data),
        &std::env::current_exe().ok()?,
        env!("CARGO_PKG_VERSION"),
    )
}

pub fn check(api_base_url: String) -> Result<LoaderUpdateCheck, String> {
    fetch_update_manifest(&api_base_url)
}

fn safe_version(value: &str) -> String {
    value
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '.' || character == '-' {
                character
            } else {
                '_'
            }
        })
        .collect()
}

fn installer_extension(manifest: &LoaderUpdateManifest) -> Result<String, String> {
    manifest
        .download_url
        .split(['?', '#'])
        .next()
        .and_then(|url| url.rsplit('/').next())
        .and_then(|name| name.rsplit('.').next())
        .map(|value| value.to_ascii_lowercase())
        .filter(|value| value == "exe")
        .ok_or_else(|| "loader update must be a per-user NSIS installer".to_string())
}

fn download_file(manifest: &LoaderUpdateManifest, destination: &Path) -> Result<(), String> {
    let response = ureq::get(&manifest.download_url)
        .timeout(UPDATE_REQUEST_TIMEOUT)
        .call()
        .map_err(|error| format!("could not download loader update: {error}"))?;
    if let Some(content_length) = response.header("content-length") {
        let length = content_length
            .parse::<u64>()
            .map_err(|_| "loader update content length is invalid".to_string())?;
        if length > MAX_UPDATE_SIZE {
            return Err("loader update is too large".to_string());
        }
    }
    let mut reader = response.into_reader();
    let mut file = File::create(destination)
        .map_err(|error| format!("could not create loader update file: {error}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    let mut total = 0_u64;
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|error| format!("could not read loader update: {error}"))?;
        if read == 0 {
            break;
        }
        total += read as u64;
        if total > MAX_UPDATE_SIZE {
            return Err("loader update is too large".to_string());
        }
        file.write_all(&buffer[..read])
            .map_err(|error| format!("could not save loader update: {error}"))?;
        hasher.update(&buffer[..read]);
    }
    file.flush()
        .map_err(|error| format!("could not flush loader update: {error}"))?;
    let actual = format!("{:x}", hasher.finalize());
    if !actual.eq_ignore_ascii_case(&manifest.sha256) {
        return Err("loader update SHA-256 does not match the signed manifest".to_string());
    }
    Ok(())
}

pub fn download(api_base_url: String) -> Result<DownloadedLoaderUpdate, String> {
    let check = fetch_update_manifest(&api_base_url)?;
    let manifest = check
        .update
        .ok_or_else(|| "no loader update is available".to_string())?;
    let extension = installer_extension(&manifest)?;
    let update_directory = std::env::temp_dir().join("LumaTL").join("updates");
    fs::create_dir_all(&update_directory)
        .map_err(|error| format!("could not create loader update directory: {error}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let filename = format!(
        "{}-{}-{}.{}",
        safe_version(&manifest.version),
        &manifest.sha256[..12],
        stamp,
        extension
    );
    let final_path = update_directory.join(filename);
    let partial_path = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));
    let result = download_file(&manifest, &partial_path).and_then(|_| {
        fs::rename(&partial_path, &final_path)
            .map_err(|error| format!("could not finalize loader update: {error}"))
    });
    if result.is_err() {
        let _ = fs::remove_file(&partial_path);
    }
    result.map(|_| DownloadedLoaderUpdate {
        path: final_path.to_string_lossy().to_string(),
        version: manifest.version,
        sha256: manifest.sha256,
    })
}

fn powershell_literal(value: &str) -> String {
    value.replace('\'', "''")
}

fn install_script(
    launcher_pid: u32,
    installer: &Path,
    launcher: &Path,
    version: &str,
    blocked_file: &Path,
) -> String {
    format!(
        "$ErrorActionPreference='Stop'; $launcherPid={}; $installer='{}'; $launcher='{}'; $version='{}'; $blockedFile='{}'; $blockDir=Split-Path -Parent $blockedFile; New-Item -ItemType Directory -Path $blockDir -Force | Out-Null; Set-Content -LiteralPath $blockedFile -Value $version -NoNewline; try {{ Wait-Process -Id $launcherPid -ErrorAction Stop }} catch {{}}; $installSucceeded=$false; $targetLauncher=$null; try {{ $installKey='HKCU:\\{}'; $installDirectory=$null; if (Test-Path -LiteralPath $installKey) {{ $installDirectory=(Get-Item -LiteralPath $installKey).GetValue('') }}; if ([string]::IsNullOrWhiteSpace($installDirectory)) {{ $installDirectory=Join-Path $env:LOCALAPPDATA '{}' }}; $targetLauncher=Join-Path $installDirectory '{}'; $result=Start-Process -FilePath $installer -ArgumentList '/S /UPDATE' -Wait -PassThru -WindowStyle Hidden; if ($result.ExitCode -in @(0, 3010) -and (Test-Path -LiteralPath $targetLauncher)) {{ $installedVersion=(Get-Item -LiteralPath $targetLauncher).VersionInfo.ProductVersion; $installSucceeded=($installedVersion -eq $version) }} }} catch {{ $installSucceeded=$false }}; if ($installSucceeded) {{ $activeFile=Join-Path $blockDir 'active-install.json'; $activeJson=@{{ launcher_path=$targetLauncher; version=$version }} | ConvertTo-Json -Compress; [System.IO.File]::WriteAllText($activeFile,$activeJson,[System.Text.Encoding]::UTF8); Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue; Remove-Item -LiteralPath $blockedFile -Force -ErrorAction SilentlyContinue; $runningTarget=Get-Process -Name 'lumatl-loader' -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -ieq $targetLauncher }}; if (-not $runningTarget) {{ Start-Process -FilePath $targetLauncher }} }} else {{ Start-Process -FilePath $launcher }}",
        launcher_pid,
        powershell_literal(&installer.to_string_lossy()),
        powershell_literal(&launcher.to_string_lossy()),
        powershell_literal(version),
        powershell_literal(&blocked_file.to_string_lossy()),
        USER_INSTALL_REGISTRY_KEY,
        USER_INSTALL_DIRECTORY,
        USER_INSTALL_EXECUTABLE
    )
}

pub fn schedule_install_and_relaunch(
    update: &DownloadedLoaderUpdate,
    executable: &Path,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let installer = Path::new(&update.path);
        let extension = installer
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if extension != "exe" {
            return Err("loader installer type is invalid".to_string());
        }
        let local_app_data = std::env::var_os("LOCALAPPDATA")
            .ok_or_else(|| "LOCALAPPDATA is not available for update recovery state".to_string())?;
        let blocked_marker = auto_install_blocked_marker_path(Path::new(&local_app_data));
        let script = install_script(
            std::process::id(),
            installer,
            executable,
            &update.version,
            &blocked_marker,
        );
        let encoded = STANDARD.encode(
            script
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect::<Vec<_>>(),
        );
        Command::new("powershell.exe")
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|error| format!("could not prepare the launcher restart: {error}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (update, executable);
        Err("loader installer is supported by the Windows desktop build".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        canonical_json, install_script, parse_version, version_is_newer, LoaderUpdateManifest,
    };
    use std::fs;
    use std::path::Path;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn manifest() -> LoaderUpdateManifest {
        LoaderUpdateManifest {
            channel: "stable".to_string(),
            version: "0.2.0".to_string(),
            min_supported_version: "0.1.0".to_string(),
            download_url: "https://updates.example/lumatl-0.2.0.exe".to_string(),
            sha256: "a".repeat(64),
            published_at: None,
            release_summary: None,
            release_notes: None,
            release_signature: None,
            signature: "signature".to_string(),
        }
    }

    #[test]
    fn canonical_manifest_order_matches_signer_contract() {
        assert_eq!(
            canonical_json(&manifest()),
            "{\"channel\":\"stable\",\"download_url\":\"https://updates.example/lumatl-0.2.0.exe\",\"min_supported_version\":\"0.1.0\",\"sha256\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"version\":\"0.2.0\"}"
        );
    }

    #[test]
    fn canonical_manifest_signs_release_summary_and_notes() {
        let mut with_notes = manifest();
        with_notes.release_summary = Some("Новый запуск и лента новостей".to_string());
        with_notes.published_at = Some("2026-10-29T16:10:00.000Z".to_string());
        with_notes.release_notes = Some(vec!["Автоустановка при старте".to_string()]);
        assert_eq!(
            canonical_json(&with_notes),
            "{\"channel\":\"stable\",\"download_url\":\"https://updates.example/lumatl-0.2.0.exe\",\"min_supported_version\":\"0.1.0\",\"published_at\":\"2026-10-29T16:10:00.000Z\",\"release_notes\":[\"Автоустановка при старте\"],\"release_summary\":\"Новый запуск и лента новостей\",\"sha256\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"version\":\"0.2.0\"}"
        );
    }

    #[test]
    fn versions_are_compared_numerically() {
        assert!(version_is_newer("0.2", "0.1.9").unwrap());
        assert!(!version_is_newer("0.1.0", "0.1").unwrap());
        assert_eq!(parse_version("1.2.3").unwrap(), vec![1, 2, 3]);
        assert!(super::version_is_at_least("0.1.0", "0.1").unwrap());
        assert!(!super::version_is_at_least("0.0.9", "0.1").unwrap());
    }

    #[test]
    fn same_version_manifest_does_not_create_a_spurious_update() {
        assert!(!version_is_newer("0.1.5", "0.1.5").unwrap());
        assert!(!version_is_newer("0.1.4", "0.1.5").unwrap());
        assert!(version_is_newer("0.1.6", "0.1.5").unwrap());
    }

    #[test]
    fn automatic_install_retry_guard_is_scoped_to_local_app_data() {
        let marker = super::auto_install_blocked_marker_path(std::path::Path::new(
            r"C:\Users\player\AppData\Local",
        ));
        assert_eq!(
            marker,
            std::path::PathBuf::from(
                r"C:\Users\player\AppData\Local\LumaTL\updates\auto-install-blocked-version"
            )
        );
    }

    #[test]
    fn update_relaunch_script_runs_per_user_nsis_silently_and_keeps_a_fallback() {
        let script = install_script(
            42,
            Path::new(r"C:\Users\player\AppData\Local\Temp\LumaTL\0.8.0-setup.exe"),
            Path::new(r"C:\Program Files\LumaTL Loader\lumatl-loader.exe"),
            "0.8.0",
            Path::new(r"C:\Users\player\AppData\Local\LumaTL\updates\blocked"),
        );

        assert!(script.contains("Wait-Process -Id $launcherPid"));
        assert!(script.contains("-ArgumentList '/S /UPDATE'"));
        assert!(script.contains(r"HKCU:\Software\lumatl\LumaTL Loader"));
        assert!(script.contains("$installedVersion -eq $version"));
        assert!(script.contains("active-install.json"));
        assert!(script.contains("else { Start-Process -FilePath $launcher }"));
        assert!(!script.contains("msiexec"));
    }

    #[test]
    fn preferred_launcher_redirects_old_shortcuts_only_to_a_newer_user_install() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("lumatl-update-{}-{unique}", std::process::id()));
        let local_app_data = root.join("AppData/Local");
        let user_launcher = local_app_data
            .join(super::USER_INSTALL_DIRECTORY)
            .join(super::USER_INSTALL_EXECUTABLE);
        let old_launcher = root
            .join("Program Files")
            .join(super::USER_INSTALL_DIRECTORY)
            .join(super::USER_INSTALL_EXECUTABLE);
        fs::create_dir_all(user_launcher.parent().unwrap()).unwrap();
        fs::create_dir_all(old_launcher.parent().unwrap()).unwrap();
        fs::write(&user_launcher, b"user launcher").unwrap();
        fs::write(&old_launcher, b"old launcher").unwrap();

        let marker = super::active_user_install_marker_path(&local_app_data);
        fs::create_dir_all(marker.parent().unwrap()).unwrap();
        fs::write(
            &marker,
            serde_json::json!({
                "launcher_path": user_launcher,
                "version": "0.8.0"
            })
            .to_string(),
        )
        .unwrap();

        let redirected =
            super::preferred_user_launcher_target(&local_app_data, &old_launcher, "0.7.7");
        assert_eq!(redirected, Some(user_launcher.canonicalize().unwrap()));

        fs::write(
            &marker,
            serde_json::json!({
                "launcher_path": user_launcher,
                "version": "0.7.6"
            })
            .to_string(),
        )
        .unwrap();
        assert!(
            super::preferred_user_launcher_target(&local_app_data, &old_launcher, "0.7.7")
                .is_none()
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn manifest_validation_is_fail_closed() {
        let valid = manifest();
        assert!(super::validate_manifest(&valid, "0.1.0").is_ok());
        assert!(super::validate_manifest(
            &LoaderUpdateManifest {
                download_url: "http://evil.example/update.exe".to_string(),
                ..valid.clone()
            },
            "0.1.0"
        )
        .is_err());
        assert!(super::validate_manifest(
            &LoaderUpdateManifest {
                sha256: "not-a-hash".to_string(),
                ..valid
            },
            "0.1.0"
        )
        .is_err());
    }

    #[test]
    fn manifest_validation_rejects_unsupported_channels_and_installer_types() {
        let valid = manifest();
        assert!(super::validate_manifest(
            &LoaderUpdateManifest {
                channel: "nightly".to_string(),
                ..valid.clone()
            },
            "0.1.0"
        )
        .is_err());
        assert!(super::validate_manifest(
            &LoaderUpdateManifest {
                download_url: "https://updates.example/lumatl-0.2.0.zip".to_string(),
                ..valid
            },
            "0.1.0"
        )
        .is_err());
    }

    #[test]
    fn manifest_validation_enforces_minimum_and_newer_versions() {
        let valid = manifest();
        assert!(super::validate_manifest(
            &LoaderUpdateManifest {
                min_supported_version: "0.2.0".to_string(),
                ..valid.clone()
            },
            "0.1.9"
        )
        .is_err());
        assert!(super::validate_manifest(
            &LoaderUpdateManifest {
                version: "0.1.0".to_string(),
                ..valid
            },
            "0.1.0"
        )
        .is_err());
    }

    #[test]
    fn manifest_validation_allows_loopback_http_only_in_debug_builds() {
        let valid = manifest();
        let local_http = LoaderUpdateManifest {
            download_url: "http://127.0.0.1:8080/lumatl-0.2.0.exe".to_string(),
            ..valid
        };
        assert_eq!(
            super::validate_manifest(&local_http, "0.1.0").is_ok(),
            cfg!(debug_assertions)
        );
        assert!(!super::is_allowed_http_url(
            "http://updates.example/lumatl-0.2.0.exe",
            true
        ));
        assert!(!super::is_allowed_http_url(
            "http://localhost.evil.example/lumatl-0.2.0.exe",
            true
        ));
        assert!(super::is_allowed_http_url(
            "https://updates.example/lumatl-0.2.0.exe",
            false
        ));
    }
}
