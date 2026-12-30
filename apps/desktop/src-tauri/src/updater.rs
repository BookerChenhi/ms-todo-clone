use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::process::Command;
use std::time::Duration;

const CF_LATEST_MANIFEST_URL: &str = "https://my-ms-todo.pages.dev/downloads/latest.json";
const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/BookerChenhi/ms-todo-clone/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateInfo {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub download_url: Option<String>,
    pub expected_sha256: Option<String>,
    pub release_url: Option<String>,
    pub notes: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfManifestAsset {
    name: String,
    url: String,
    sha256: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfLatestManifest {
    version: String,
    release_url: Option<String>,
    notes: Option<String>,
    cloud_setup: Option<CfManifestAsset>,
    local_setup: Option<CfManifestAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseResponse {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    assets: Vec<GithubReleaseAsset>,
}

pub fn current_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

pub fn is_local_edition() -> bool {
    cfg!(feature = "local-edition")
}

pub(crate) fn parse_semver(raw: &str) -> (u32, u32, u32) {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let mut parts = clean.split('.').map(|p| {
        p.chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse::<u32>()
            .unwrap_or(0)
    });
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub(crate) fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

/// Parses Windows `Internet Settings\ProxyServer` strings such as:
/// - `127.0.0.1:7890`
/// - `http=127.0.0.1:7890;https=127.0.0.1:7890`
/// - `http://127.0.0.1:7890`
pub(crate) fn parse_windows_proxy_server(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.contains('=') {
        let mut https_candidate: Option<&str> = None;
        let mut http_candidate: Option<&str> = None;
        for part in trimmed.split(';') {
            let part = part.trim();
            if let Some((scheme, addr)) = part.split_once('=') {
                let scheme_lower = scheme.trim().to_ascii_lowercase();
                let addr = addr.trim();
                if addr.is_empty() {
                    continue;
                }
                if scheme_lower == "https" {
                    https_candidate = Some(addr);
                } else if scheme_lower == "http" {
                    http_candidate = Some(addr);
                }
            }
        }
        let chosen = https_candidate.or(http_candidate)?;
        return if chosen.contains("://") {
            Some(chosen.to_string())
        } else {
            Some(format!("http://{chosen}"))
        };
    }

    if trimmed.contains("://") {
        Some(trimmed.to_string())
    } else {
        Some(format!("http://{trimmed}"))
    }
}

#[cfg(target_os = "windows")]
fn read_windows_system_proxy() -> Option<String> {
    use std::ptr;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        REG_DWORD, REG_SZ, REG_VALUE_TYPE,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe {
        let subkey = to_wide(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings");
        let mut hkey: HKEY = ptr::null_mut();
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) != 0
            || hkey.is_null()
        {
            return None;
        }

        let enable_name = to_wide("ProxyEnable");
        let mut enabled: u32 = 0;
        let mut val_type: REG_VALUE_TYPE = 0;
        let mut data_len: u32 = std::mem::size_of::<u32>() as u32;
        let enable_ok = RegQueryValueExW(
            hkey,
            enable_name.as_ptr(),
            ptr::null(),
            &mut val_type,
            &mut enabled as *mut u32 as *mut u8,
            &mut data_len,
        ) == 0
            && val_type == REG_DWORD
            && enabled != 0;

        if !enable_ok {
            let _ = RegCloseKey(hkey);
            return None;
        }

        let server_name = to_wide("ProxyServer");
        let mut buf = [0u16; 512];
        let mut buf_bytes = (buf.len() * std::mem::size_of::<u16>()) as u32;
        let mut server_type: REG_VALUE_TYPE = 0;
        let server_ok = RegQueryValueExW(
            hkey,
            server_name.as_ptr(),
            ptr::null(),
            &mut server_type,
            buf.as_mut_ptr() as *mut u8,
            &mut buf_bytes,
        ) == 0
            && server_type == REG_SZ;

        let _ = RegCloseKey(hkey);
        if !server_ok {
            return None;
        }

        let wide_len = (buf_bytes as usize / 2).min(buf.len());
        let raw = String::from_utf16_lossy(&buf[..wide_len])
            .trim_end_matches('\0')
            .to_string();
        parse_windows_proxy_server(&raw)
    }
}

#[cfg(not(target_os = "windows"))]
fn read_windows_system_proxy() -> Option<String> {
    None
}

pub(crate) fn build_http_agent_with_timeout(total_timeout: Duration) -> ureq::Agent {
    let mut builder = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(total_timeout)
        .timeout(total_timeout)
        .user_agent(&format!("ms-todo-clone-desktop/{}", current_version()));

    // Prefer explicit env proxy if set, otherwise auto-detect Windows system proxy (Clash/v2rayN/corporate proxy)
    let has_env_proxy = std::env::var("HTTPS_PROXY")
        .or_else(|_| std::env::var("https_proxy"))
        .or_else(|_| std::env::var("HTTP_PROXY"))
        .or_else(|_| std::env::var("http_proxy"))
        .ok()
        .is_some_and(|v| !v.trim().is_empty());

    if !has_env_proxy {
        if let Some(proxy_url) = read_windows_system_proxy() {
            if let Ok(proxy) = ureq::Proxy::new(&proxy_url) {
                builder = builder.proxy(proxy);
            }
        }
    }

    builder.build()
}

fn build_http_agent() -> ureq::Agent {
    build_http_agent_with_timeout(Duration::from_secs(25))
}

fn find_expected_sha256(agent: &ureq::Agent, sums_url: &str, asset_name: &str) -> Option<String> {
    let resp = agent.get(sums_url).call().ok()?;
    let text = resp.into_string().ok()?;
    for line in text.lines() {
        let mut iter = line.split_whitespace();
        let hash = iter.next()?;
        let file = iter.next()?.trim_start_matches('*');
        if file.eq_ignore_ascii_case(asset_name) && hash.len() == 64 {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn parse_cf_manifest_to_info(
    manifest: CfLatestManifest,
    cur: &str,
    local: bool,
) -> DesktopUpdateInfo {
    let latest = manifest.version.trim().trim_start_matches(['v', 'V']).to_string();
    let has_update = is_newer_version(cur, &latest);
    let chosen = if local {
        manifest.local_setup
    } else {
        manifest.cloud_setup
    };

    DesktopUpdateInfo {
        has_update,
        current_version: cur.to_string(),
        latest_version: latest,
        download_url: chosen.as_ref().map(|a| a.url.clone()),
        expected_sha256: chosen
            .as_ref()
            .and_then(|a| a.sha256.clone())
            .filter(|h| h.trim().len() == 64),
        release_url: manifest.release_url.or_else(|| {
            Some("https://github.com/BookerChenhi/ms-todo-clone/releases/latest".to_string())
        }),
        notes: manifest.notes.unwrap_or_default(),
    }
}

fn check_via_cloudflare_manifest(agent: &ureq::Agent, cur: &str, local: bool) -> Result<DesktopUpdateInfo, String> {
    let resp = agent
        .get(CF_LATEST_MANIFEST_URL)
        .set("Accept", "application/json")
        .set("Cache-Control", "no-cache")
        .call()
        .map_err(|e| format!("Cloudflare 镜像检查失败: {e}"))?;

    let manifest: CfLatestManifest = resp
        .into_json()
        .map_err(|e| format!("Cloudflare 更新清单解析失败: {e}"))?;

    let _ = manifest.cloud_setup.as_ref().map(|a| &a.name);
    let _ = manifest.local_setup.as_ref().map(|a| &a.name);
    Ok(parse_cf_manifest_to_info(manifest, cur, local))
}

fn check_via_github_api(agent: &ureq::Agent, cur: &str, local: bool) -> Result<DesktopUpdateInfo, String> {
    let resp = agent
        .get(GITHUB_LATEST_RELEASE_API)
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| format!("GitHub API 检查失败: {e}"))?;

    let release: GithubReleaseResponse = resp
        .into_json()
        .map_err(|e| format!("GitHub 更新信息解析失败: {e}"))?;

    let latest = release.tag_name.trim().trim_start_matches(['v', 'V']).to_string();
    let has_update = is_newer_version(cur, &latest);

    let preferred_asset = release.assets.iter().find(|a| {
        let lower = a.name.to_ascii_lowercase();
        if local {
            lower.contains("local") && lower.ends_with("setup.exe")
        } else {
            !lower.contains("local") && lower.ends_with("setup.exe")
        }
    });

    let sums_asset = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"));

    let expected_sha256 = match (preferred_asset, sums_asset) {
        (Some(asset), Some(sums)) if has_update => {
            find_expected_sha256(agent, &sums.browser_download_url, &asset.name)
        }
        _ => None,
    };

    Ok(DesktopUpdateInfo {
        has_update,
        current_version: cur.to_string(),
        latest_version: latest,
        download_url: preferred_asset.map(|a| a.browser_download_url.clone()),
        expected_sha256,
        release_url: Some(release.html_url),
        notes: release.body.unwrap_or_default(),
    })
}

pub fn check_latest_release() -> Result<DesktopUpdateInfo, String> {
    let cur = current_version();
    let local = is_local_edition();
    let agent = build_http_agent();

    match check_via_cloudflare_manifest(&agent, cur, local) {
        Ok(info) => Ok(info),
        Err(cf_err) => match check_via_github_api(&agent, cur, local) {
            Ok(info) => Ok(info),
            Err(gh_err) => Err(format!("检查更新失败（{cf_err}；{gh_err}）")),
        },
    }
}

fn build_download_http_agent() -> ureq::Agent {
    let mut builder = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        // Intentionally NO global `.timeout(...)` total cap so slow cross-border downloads never abort at 25s!
        .user_agent(&format!("ms-todo-clone-desktop/{}", current_version()));

    let has_env_proxy = std::env::var("HTTPS_PROXY")
        .or_else(|_| std::env::var("https_proxy"))
        .or_else(|_| std::env::var("HTTP_PROXY"))
        .or_else(|_| std::env::var("http_proxy"))
        .ok()
        .is_some_and(|v| !v.trim().is_empty());

    if !has_env_proxy {
        if let Some(proxy_url) = read_windows_system_proxy() {
            if let Ok(proxy) = ureq::Proxy::new(&proxy_url) {
                builder = builder.proxy(proxy);
            }
        }
    }

    builder.build()
}

/// Derives the mirror fallback URL between Cloudflare Pages downloads and GitHub Releases
/// so a slow/blocked primary source automatically retries from the secondary mirror.
pub(crate) fn derive_fallback_download_url(primary_url: &str) -> Option<String> {
    if let Some(file_name) = primary_url.strip_prefix("https://my-ms-todo.pages.dev/downloads/") {
        let clean = file_name.split('?').next().unwrap_or(file_name).trim();
        let ver = extract_version_from_installer_name(clean)?;
        return Some(format!(
            "https://github.com/BookerChenhi/ms-todo-clone/releases/download/v{ver}/{clean}"
        ));
    }
    if primary_url.starts_with("https://github.com/BookerChenhi/ms-todo-clone/releases/download/") {
        let file_name = primary_url.rsplit('/').next()?.split('?').next()?.trim();
        if file_name.ends_with(".exe") {
            return Some(format!("https://my-ms-todo.pages.dev/downloads/{file_name}"));
        }
    }
    None
}

fn extract_version_from_installer_name(file_name: &str) -> Option<String> {
    // Matches ToDo-1.3.1-x64-Setup.exe or ToDo-Local-1.3.1-x64-Setup.exe
    for part in file_name.split('-') {
        let clean = part.trim_start_matches(['v', 'V']);
        let segs: Vec<&str> = clean.split('.').collect();
        if segs.len() == 3 && segs.iter().all(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit())) {
            return Some(clean.to_string());
        }
    }
    None
}

fn download_installer_to_path(
    agent: &ureq::Agent,
    url: &str,
    temp_path: &std::path::Path,
    expected_sha256: Option<&str>,
) -> Result<(), String> {
    let resp = agent
        .get(url)
        .call()
        .map_err(|e| format!("下载更新安装包失败: {e}"))?;

    let mut reader = resp.into_reader();
    let mut file = File::create(temp_path).map_err(|e| format!("创建临时安装文件失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    let mut header_checked = false;

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("读取更新安装包数据失败: {e}"))?;
        if n == 0 {
            break;
        }
        if !header_checked {
            if n < 2 || buf[0] != b'M' || buf[1] != b'Z' {
                let _ = std::fs::remove_file(temp_path);
                return Err("下载的文件不是有效的 Windows 安装包".to_string());
            }
            header_checked = true;
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n])
            .map_err(|e| format!("写入临时安装文件失败: {e}"))?;
    }
    file.flush().map_err(|e| format!("刷新文件失败: {e}"))?;
    drop(file);

    if let Some(expected) = expected_sha256 {
        let actual_bytes = hasher.finalize();
        let actual_hex: String = actual_bytes.iter().map(|b| format!("{b:02x}")).collect();
        if !actual_hex.eq_ignore_ascii_case(expected.trim()) {
            let _ = std::fs::remove_file(temp_path);
            return Err("安装包 SHA-256 校验失败，已中止更新".to_string());
        }
    }
    Ok(())
}

pub fn download_and_launch_installer(
    download_url: &str,
    expected_sha256: Option<&str>,
) -> Result<(), String> {
    if !download_url.starts_with("https://github.com/BookerChenhi/ms-todo-clone/")
        && !download_url.starts_with("https://objects.githubusercontent.com/")
        && !download_url.starts_with("https://release-assets.githubusercontent.com/")
        && !download_url.starts_with("https://my-ms-todo.pages.dev/downloads/")
    {
        return Err("拒绝从不受信任的下载地址更新".to_string());
    }

    let agent = build_download_http_agent();
    let mut temp_path = std::env::temp_dir();
    temp_path.push(format!(
        "ToDo-AutoUpdate-{}.exe",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    ));

    if let Err(primary_err) = download_installer_to_path(&agent, download_url, &temp_path, expected_sha256) {
        let _ = std::fs::remove_file(&temp_path);
        if let Some(fallback_url) = derive_fallback_download_url(download_url) {
            download_installer_to_path(&agent, &fallback_url, &temp_path, expected_sha256).map_err(
                |fallback_err| {
                    let _ = std::fs::remove_file(&temp_path);
                    format!("主源与备用镜像均下载失败（主源：{primary_err}；备用源：{fallback_err}）")
                },
            )?;
        } else {
            return Err(primary_err);
        }
    }

    Command::new(&temp_path)
        .spawn()
        .map_err(|e| format!("启动安装程序失败: {e}"))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_works() {
        assert!(is_newer_version("1.2.0", "1.2.1"));
        assert!(is_newer_version("v1.2.0", "v1.3.0"));
        assert!(!is_newer_version("1.2.1", "1.2.1"));
        assert!(!is_newer_version("1.2.1", "1.2.0"));
    }

    #[test]
    fn windows_proxy_parser_handles_common_formats() {
        assert_eq!(
            parse_windows_proxy_server("127.0.0.1:7890"),
            Some("http://127.0.0.1:7890".to_string())
        );
        assert_eq!(
            parse_windows_proxy_server("http=127.0.0.1:7890;https=127.0.0.1:7891"),
            Some("http://127.0.0.1:7891".to_string())
        );
        assert_eq!(
            parse_windows_proxy_server("http://127.0.0.1:10809"),
            Some("http://127.0.0.1:10809".to_string())
        );
        assert_eq!(parse_windows_proxy_server("   "), None);
    }

    #[test]
    fn derives_dual_source_fallback_urls() {
        assert_eq!(
            derive_fallback_download_url("https://my-ms-todo.pages.dev/downloads/ToDo-1.3.1-x64-Setup.exe"),
            Some("https://github.com/BookerChenhi/ms-todo-clone/releases/download/v1.3.1/ToDo-1.3.1-x64-Setup.exe".to_string())
        );
        assert_eq!(
            derive_fallback_download_url("https://my-ms-todo.pages.dev/downloads/ToDo-Local-1.3.1-x64-Setup.exe"),
            Some("https://github.com/BookerChenhi/ms-todo-clone/releases/download/v1.3.1/ToDo-Local-1.3.1-x64-Setup.exe".to_string())
        );
        assert_eq!(
            derive_fallback_download_url("https://github.com/BookerChenhi/ms-todo-clone/releases/download/v1.3.1/ToDo-1.3.1-x64-Setup.exe"),
            Some("https://my-ms-todo.pages.dev/downloads/ToDo-1.3.1-x64-Setup.exe".to_string())
        );
    }

    #[test]
    fn cf_manifest_selects_edition_asset() {
        let raw = r#"{
            "version": "1.2.2",
            "releaseUrl": "https://github.com/BookerChenhi/ms-todo-clone/releases/tag/v1.2.2",
            "notes": "Test release",
            "cloudSetup": {
                "name": "ToDo-1.2.2-x64-Setup.exe",
                "url": "https://my-ms-todo.pages.dev/downloads/ToDo-1.2.2-x64-Setup.exe",
                "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
            },
            "localSetup": {
                "name": "ToDo-Local-1.2.2-x64-Setup.exe",
                "url": "https://my-ms-todo.pages.dev/downloads/ToDo-Local-1.2.2-x64-Setup.exe",
                "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
            }
        }"#;
        let manifest: CfLatestManifest = serde_json::from_str(raw).unwrap();
        let info = parse_cf_manifest_to_info(manifest, "1.2.1", false);
        assert!(info.has_update);
        assert_eq!(info.latest_version, "1.2.2");
        assert!(info.download_url.unwrap().contains("ToDo-1.2.2-x64-Setup.exe"));
        assert_eq!(
            info.expected_sha256.unwrap(),
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        );
    }

    #[test]
    #[ignore]
    fn live_update_check_succeeds() {
        let info = check_latest_release().expect("live update check must succeed");
        println!("Live update info: {info:?}");
        assert!(!info.latest_version.is_empty());
        assert!(info.download_url.is_some());
    }
}

