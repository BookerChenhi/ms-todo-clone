use std::time::Duration;

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned = input
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(input);
    let mut out = Vec::with_capacity((cleaned.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in cleaned.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return Err(format!("无效 Base64 字符: {b}")),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

fn normalize_ai_endpoint(raw_base: &str, suffix: &str) -> Result<String, String> {
    let trimmed = raw_base.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("AI 接口地址不能为空".to_string());
    }
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("AI 接口地址必须以 http:// 或 https:// 开头".to_string());
    }
    let stripped = trimmed
        .strip_suffix("/chat/completions")
        .or_else(|| trimmed.strip_suffix("/audio/transcriptions"))
        .unwrap_or(trimmed);
    Ok(format!("{stripped}{suffix}"))
}

/// Sends an OpenAI-compatible `/chat/completions` POST request from Rust with
/// zero browser CORS restrictions, native OS certificates, and Windows system proxy support
/// (works for Cloud APIs, audio multimodal `input_audio`, web search fields, and local Ollama!).
pub fn send_ai_chat_request(
    base_url: &str,
    api_key: &str,
    payload_json: &str,
    timeout_ms: u64,
) -> Result<String, String> {
    let endpoint = normalize_ai_endpoint(base_url, "/chat/completions")?;
    let clamped_timeout = timeout_ms.clamp(3_000, 90_000);
    let agent = crate::updater::build_http_agent_with_timeout(Duration::from_millis(clamped_timeout));

    let mut req = agent
        .post(&endpoint)
        .set("Content-Type", "application/json")
        .set("Accept", "application/json");
    let key = api_key.trim();
    if !key.is_empty() {
        req = req.set("Authorization", &format!("Bearer {key}"));
    }

    match req.send_string(payload_json) {
        Ok(resp) => resp
            .into_string()
            .map_err(|e| format!("读取大模型响应失败: {e}")),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            let snippet = body.chars().take(240).collect::<String>();
            Err(format!("大模型接口返回错误 ({code}): {snippet}"))
        }
        Err(ureq::Error::Transport(err)) => Err(format!("无法连接大模型接口: {err}")),
    }
}

fn build_multipart_audio_body(
    boundary: &str,
    audio_bytes: &[u8],
    mime_type: &str,
    file_name: &str,
    model: &str,
    language: Option<&str>,
) -> Vec<u8> {
    let mut out = Vec::with_capacity(audio_bytes.len() + 512);
    out.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{file_name}\"\r\nContent-Type: {mime_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    out.extend_from_slice(audio_bytes);
    out.extend_from_slice(b"\r\n");

    out.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n"
        )
        .as_bytes(),
    );
    if let Some(lang) = language.map(str::trim).filter(|s| !s.is_empty()) {
        out.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{lang}\r\n"
            )
            .as_bytes(),
        );
    }
    out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    out
}

/// Builds a normalized Deepgram `/listen` URL with smart_format & language/detect_language.
fn build_deepgram_listen_endpoint(
    raw_base: &str,
    model: &str,
    language: Option<&str>,
) -> Result<String, String> {
    let trimmed = raw_base.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        "https://api.deepgram.com/v1"
    } else {
        trimmed.strip_suffix("/listen").unwrap_or(trimmed)
    };
    if !base.starts_with("https://") && !base.starts_with("http://") {
        return Err("Deepgram 接口地址必须以 http:// 或 https:// 开头".to_string());
    }
    let safe_model = if model.trim().is_empty() {
        "nova-2"
    } else {
        model.trim()
    };
    let lang_param = match language.map(str::trim).filter(|s| !s.is_empty()) {
        Some("auto") | None => "detect_language=true".to_string(),
        Some(l) => format!("language={l}"),
    };
    Ok(format!(
        "{base}/listen?model={safe_model}&smart_format=true&punctuate=true&{lang_param}"
    ))
}

fn normalize_tavily_search_endpoint(raw_base: &str) -> Result<String, String> {
    let trimmed = raw_base.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        "https://api.tavily.com"
    } else {
        trimmed.strip_suffix("/search").unwrap_or(trimmed)
    };
    if !base.starts_with("https://") && !base.starts_with("http://") {
        return Err("Tavily 接口地址必须以 http:// 或 https:// 开头".to_string());
    }
    Ok(format!("{base}/search"))
}

/// Sends a Tavily `/search` POST request from Rust (zero CORS, native OS certs & Windows proxy).
pub fn send_tavily_search_request(
    base_url: &str,
    api_key: &str,
    payload_json: &str,
    timeout_ms: u64,
) -> Result<String, String> {
    let endpoint = normalize_tavily_search_endpoint(base_url)?;
    let key = api_key.trim();
    if key.is_empty() {
        return Err("请先配置 Tavily API Key（tvly-...）".to_string());
    }
    let clamped_timeout = timeout_ms.clamp(3_000, 60_000);
    let agent = crate::updater::build_http_agent_with_timeout(Duration::from_millis(clamped_timeout));

    match agent
        .post(&endpoint)
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .set("Authorization", &format!("Bearer {key}"))
        .send_string(payload_json)
    {
        Ok(resp) => resp
            .into_string()
            .map_err(|e| format!("读取 Tavily 搜索响应失败: {e}")),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            let snippet = body.chars().take(240).collect::<String>();
            Err(format!("Tavily 搜索返回错误 ({code}): {snippet}"))
        }
        Err(ureq::Error::Transport(err)) => Err(format!("无法连接 Tavily 搜索服务: {err}")),
    }
}

/// Sends a speech transcription request via either Deepgram (`/v1/listen`, raw binary + Token auth)
/// or OpenAI-compatible (`/audio/transcriptions`, multipart/form-data + Bearer auth).
pub fn send_ai_transcribe_request(
    provider: &str,
    base_url: &str,
    api_key: &str,
    model: &str,
    audio_base64: &str,
    mime_type: &str,
    file_name: &str,
    language: Option<&str>,
    timeout_ms: u64,
) -> Result<String, String> {
    let audio_bytes = decode_base64(audio_base64)?;
    let safe_mime = if mime_type.trim().is_empty() {
        "audio/wav"
    } else {
        mime_type.trim()
    };
    let clamped_timeout = timeout_ms.clamp(5_000, 90_000);
    let agent = crate::updater::build_http_agent_with_timeout(Duration::from_millis(clamped_timeout));

    if provider.eq_ignore_ascii_case("deepgram") {
        let key = api_key.trim();
        if key.is_empty() {
            return Err("请先配置 Deepgram API Key".to_string());
        }
        let endpoint = build_deepgram_listen_endpoint(base_url, model, language)?;
        return match agent
            .post(&endpoint)
            .set("Authorization", &format!("Token {key}"))
            .set("Content-Type", safe_mime)
            .set("Accept", "application/json")
            .send_bytes(&audio_bytes)
        {
            Ok(resp) => resp
                .into_string()
                .map_err(|e| format!("读取 Deepgram 语音响应失败: {e}")),
            Err(ureq::Error::Status(code, resp)) => {
                let text = resp.into_string().unwrap_or_default();
                let snippet = text.chars().take(240).collect::<String>();
                Err(format!("Deepgram 语音识别返回错误 ({code}): {snippet}"))
            }
            Err(ureq::Error::Transport(err)) => Err(format!("无法连接 Deepgram 语音服务: {err}")),
        };
    }

    // OpenAI-compatible /audio/transcriptions multipart fallback
    let endpoint = normalize_ai_endpoint(base_url, "/audio/transcriptions")?;
    let boundary = "----MsTodoAudioBoundary7MA4YWxkTrZu0gW";
    let safe_name = if file_name.trim().is_empty() {
        "recording.wav"
    } else {
        file_name.trim()
    };
    let safe_model = if model.trim().is_empty() {
        "whisper-1"
    } else {
        model.trim()
    };
    let lang_opt = language.filter(|l| !l.eq_ignore_ascii_case("auto"));

    let body = build_multipart_audio_body(
        boundary,
        &audio_bytes,
        safe_mime,
        safe_name,
        safe_model,
        lang_opt,
    );

    let mut req = agent
        .post(&endpoint)
        .set("Content-Type", &format!("multipart/form-data; boundary={boundary}"))
        .set("Accept", "application/json");
    let key = api_key.trim();
    if !key.is_empty() {
        req = req.set("Authorization", &format!("Bearer {key}"));
    }

    match req.send_bytes(&body) {
        Ok(resp) => resp
            .into_string()
            .map_err(|e| format!("读取语音转写响应失败: {e}")),
        Err(ureq::Error::Status(code, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            let snippet = text.chars().take(240).collect::<String>();
            Err(format!("语音转写接口返回错误 ({code}): {snippet}"))
        }
        Err(ureq::Error::Transport(err)) => Err(format!("无法连接语音转写接口: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_openai_compatible_endpoints() {
        assert_eq!(
            normalize_ai_endpoint("https://api.deepseek.com/v1/", "/chat/completions").unwrap(),
            "https://api.deepseek.com/v1/chat/completions"
        );
        assert_eq!(
            normalize_ai_endpoint("http://127.0.0.1:11434/v1", "/chat/completions").unwrap(),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            normalize_ai_endpoint("https://api.openai.com/v1/chat/completions", "/audio/transcriptions").unwrap(),
            "https://api.openai.com/v1/audio/transcriptions"
        );
        assert!(normalize_ai_endpoint("ftp://bad", "/chat/completions").is_err());
    }

    #[test]
    fn normalizes_tavily_and_deepgram_endpoints() {
        assert_eq!(
            normalize_tavily_search_endpoint("").unwrap(),
            "https://api.tavily.com/search"
        );
        assert_eq!(
            normalize_tavily_search_endpoint("https://proxy.example.com/search/").unwrap(),
            "https://proxy.example.com/search"
        );
        assert_eq!(
            build_deepgram_listen_endpoint("", "nova-2", Some("auto")).unwrap(),
            "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true&detect_language=true"
        );
        assert_eq!(
            build_deepgram_listen_endpoint("https://api.deepgram.com/v1/listen", "nova-3", Some("zh-CN")).unwrap(),
            "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&language=zh-CN"
        );
    }

    #[test]
    fn builds_valid_multipart_audio_payload() {
        let payload = build_multipart_audio_body(
            "TESTBOUNDARY",
            b"RIFFWAVE",
            "audio/wav",
            "clip.wav",
            "whisper-1",
            Some("zh"),
        );
        let text = String::from_utf8_lossy(&payload);
        assert!(text.contains("--TESTBOUNDARY\r\n"));
        assert!(text.contains("filename=\"clip.wav\""));
        assert!(text.contains("RIFFWAVE"));
        assert!(text.contains("whisper-1"));
        assert!(text.contains("name=\"language\"\r\n\r\nzh"));
        assert!(text.ends_with("--TESTBOUNDARY--\r\n"));
        assert_eq!(
            decode_base64("data:audio/wav;base64,UklGRldBVkU=").unwrap(),
            b"RIFFWAVE"
        );
    }
}
