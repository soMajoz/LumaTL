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

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct LoaderUpdateManifest {
    pub channel: String,
    pub version: String,
    pub min_supported_version: String,
    pub download_url: String,
    pub sha256: String,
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
}

#[derive(Clone, Debug, Serialize)]
pub struct DownloadedLoaderUpdate {
    pub path: String,
    pub version: String,
    pub sha256: String,
}

fn canonical_json(manifest: &LoaderUpdateManifest) -> String {
    format!(
        "{{\"channel\":{},\"download_url\":{},\"min_supported_version\":{},\"sha256\":{},\"version\":{}}}",
        serde_json::to_string(&manifest.channel).expect("strings are serializable"),
        serde_json::to_string(&manifest.download_url).expect("strings are serializable"),
        serde_json::to_string(&manifest.min_supported_version).expect("strings are serializable"),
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
    let signature_bytes = STANDARD
        .decode(&manifest.signature)
        .map_err(|_| "loader update signature encoding is invalid".to_string())?;
    let signature = Signature::try_from(signature_bytes.as_slice())
        .map_err(|_| "loader update signature is invalid".to_string())?;
    let verifier = VerifyingKey::<Sha256>::new(key);
    verifier
        .verify(canonical_json(manifest).as_bytes(), &signature)
        .map_err(|_| "loader update signature verification failed".to_string())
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
    if !matches!(extension.as_deref(), Some("msi") | Some("exe")) {
        return Err("loader update must be an MSI or EXE installer".to_string());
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
        });
    };
    verify_manifest_signature(&manifest, embedded_public_key()?)?;
    validate_manifest(&manifest, &current_version)?;
    Ok(LoaderUpdateCheck {
        current_version,
        update: Some(manifest),
    })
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
        .filter(|value| value == "msi" || value == "exe")
        .ok_or_else(|| "loader update installer type is invalid".to_string())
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

pub fn install(api_base_url: String) -> Result<DownloadedLoaderUpdate, String> {
    let update = download(api_base_url)?;
    #[cfg(windows)]
    {
        let extension = Path::new(&update.path)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if extension == "msi" {
            Command::new("msiexec.exe")
                .args(["/i", &update.path])
                .spawn()
                .map_err(|error| format!("could not start MSI installer: {error}"))?;
        } else {
            Command::new(&update.path)
                .spawn()
                .map_err(|error| format!("could not start loader installer: {error}"))?;
        }
        return Ok(update);
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("true");
        Err("loader installer is supported by the Windows desktop build".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{canonical_json, parse_version, version_is_newer, LoaderUpdateManifest};

    fn manifest() -> LoaderUpdateManifest {
        LoaderUpdateManifest {
            channel: "stable".to_string(),
            version: "0.2.0".to_string(),
            min_supported_version: "0.1.0".to_string(),
            download_url: "https://updates.example/lumatl-0.2.0.msi".to_string(),
            sha256: "a".repeat(64),
            signature: "signature".to_string(),
        }
    }

    #[test]
    fn canonical_manifest_order_matches_signer_contract() {
        assert_eq!(
            canonical_json(&manifest()),
            "{\"channel\":\"stable\",\"download_url\":\"https://updates.example/lumatl-0.2.0.msi\",\"min_supported_version\":\"0.1.0\",\"sha256\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"version\":\"0.2.0\"}"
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
}
