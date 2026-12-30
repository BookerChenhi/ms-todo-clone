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

/// Sends an OpenAI-compatible `/audio/transcriptions` multipart/form-data request from Rust.
pub fn send_ai_transcribe_request(
    base_url: &str,
    api_key: &str,
    model: &str,
    audio_base64: &str,
    mime_type: &str,
    file_name: &str,
    language: Option<&str>,
    timeout_ms: u64,
) -> Result<String, String> {
    let endpoint = normalize_ai_endpoint(base_url, "/audio/transcriptions")?;
    let audio_bytes = decode_base64(audio_base64)?;

    let boundary = "----MsTodoAudioBoundary7MA4YWxkTrZu0gW";
    let safe_mime = if mime_type.trim().is_empty() {
        "audio/wav"
    } else {
        mime_type.trim()
    };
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

    let body = build_multipart_audio_body(
        boundary,
        &audio_bytes,
        safe_mime,
        safe_name,
        safe_model,
        language,
    );

    let clamped_timeout = timeout_ms.clamp(5_000, 90_000);
    let agent = crate::updater::build_http_agent_with_timeout(Duration::from_millis(clamped_timeout));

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
