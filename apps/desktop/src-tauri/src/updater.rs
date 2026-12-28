use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::process::Command;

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

fn parse_semver(raw: &str) -> (u32, u32, u32) {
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

fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

fn find_expected_sha256(sums_url: &str, asset_name: &str) -> Option<String> {
    let resp = ureq::get(sums_url)
        .set("User-Agent", &format!("ms-todo-clone-desktop/{}", current_version()))
        .call()
        .ok()?;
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

pub fn check_latest_release() -> Result<DesktopUpdateInfo, String> {
    let cur = current_version().to_string();
    let resp = ureq::get(GITHUB_LATEST_RELEASE_API)
        .set("User-Agent", &format!("ms-todo-clone-desktop/{cur}"))
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| format!("无法连接 GitHub 检查更新: {e}"))?;

    let release: GithubReleaseResponse = resp
        .into_json()
        .map_err(|e| format!("解析更新信息失败: {e}"))?;

    let latest = release.tag_name.trim().trim_start_matches(['v', 'V']).to_string();
    let has_update = is_newer_version(&cur, &latest);

    let local = is_local_edition();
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
            find_expected_sha256(&sums.browser_download_url, &asset.name)
        }
        _ => None,
    };

    Ok(DesktopUpdateInfo {
        has_update,
        current_version: cur,
        latest_version: latest,
        download_url: preferred_asset.map(|a| a.browser_download_url.clone()),
        expected_sha256,
        release_url: Some(release.html_url),
        notes: release.body.unwrap_or_default(),
    })
}

pub fn download_and_launch_installer(
    download_url: &str,
    expected_sha256: Option<&str>,
) -> Result<(), String> {
    if !download_url.starts_with("https://github.com/BookerChenhi/ms-todo-clone/")
        && !download_url.starts_with("https://objects.githubusercontent.com/")
        && !download_url.starts_with("https://my-ms-todo.pages.dev/downloads/")
    {
        return Err("拒绝从不受信任的下载地址更新".to_string());
    }

    let resp = ureq::get(download_url)
        .set("User-Agent", &format!("ms-todo-clone-desktop/{}", current_version()))
        .call()
        .map_err(|e| format!("下载更新安装包失败: {e}"))?;

    let mut reader = resp.into_reader();
    let mut temp_path = std::env::temp_dir();
    temp_path.push(format!(
        "ToDo-AutoUpdate-{}.exe",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    ));

    let mut file = File::create(&temp_path).map_err(|e| format!("创建临时安装文件失败: {e}"))?;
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
                let _ = std::fs::remove_file(&temp_path);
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
            let _ = std::fs::remove_file(&temp_path);
            return Err("安装包 SHA-256 校验失败，已中止更新".to_string());
        }
    }

    Command::new(&temp_path)
        .spawn()
        .map_err(|e| format!("启动安装程序失败: {e}"))?;

    Ok(())
}
