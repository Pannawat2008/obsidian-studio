use crate::models::{ChapterItem, VideoProject};
use thiserror::Error;

pub const TITLE_MAX_CHARS: usize = 100;
pub const DESC_MAX_CHARS: usize = 5000;
pub const TAGS_MAX_CHARS: usize = 500;
pub const URL_MAX_CHARS: usize = 2048;
pub const FILENAME_MAX_CHARS: usize = 180;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ValidationError {
    #[error("title is required")]
    EmptyTitle,
    #[error("title exceeds {TITLE_MAX_CHARS} characters")]
    TitleTooLong,
    #[error("description exceeds {DESC_MAX_CHARS} characters")]
    DescriptionTooLong,
    #[error("tags exceed YouTube {TAGS_MAX_CHARS}-character budget")]
    TagsTooLong,
    #[error("invalid chapter timestamp: {0}")]
    InvalidChapterTime(String),
    #[error("first chapter must start at 00:00")]
    ChapterMustStartAtZero,
    #[error("chapters must be in ascending order")]
    ChaptersNotMonotonic,
    #[error("invalid shot kind: {0}")]
    InvalidShotKind(String),
    #[error("invalid or disallowed URL: {0}")]
    InvalidUrl(String),
    #[error("invalid target date format: {0}")]
    InvalidDate(String),
    #[error("disallowed or empty file payload: {0}")]
    InvalidFilePayload(String),
    #[error("invalid identifier")]
    InvalidId,
}

pub fn validate_id(id: &str) -> Result<(), ValidationError> {
    if id.is_empty() || id.len() > 100 {
        return Err(ValidationError::InvalidId);
    }
    if id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        Ok(())
    } else {
        Err(ValidationError::InvalidId)
    }
}

pub fn count_tags_chars(tags: &[String]) -> usize {
    let cleaned: Vec<&str> = tags
        .iter()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .collect();
    if cleaned.is_empty() {
        return 0;
    }
    cleaned
        .iter()
        .map(|t| t.chars().count())
        .sum::<usize>()
        .saturating_add(cleaned.len().saturating_sub(1))
}

pub fn parse_timestamp_seconds(ts: &str) -> Option<u64> {
    let trimmed = ts.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    match parts.as_slice() {
        [mm, ss] => {
            if mm.is_empty() || mm.len() > 3 || ss.len() != 2 {
                return None;
            }
            if !mm.bytes().all(|b| b.is_ascii_digit()) || !ss.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let m: u64 = mm.parse().ok()?;
            let s: u64 = ss.parse().ok()?;
            if s >= 60 {
                return None;
            }
            Some(m * 60 + s)
        }
        [hh, mm, ss] => {
            if hh.is_empty() || hh.len() > 3 || mm.len() != 2 || ss.len() != 2 {
                return None;
            }
            if !hh.bytes().all(|b| b.is_ascii_digit())
                || !mm.bytes().all(|b| b.is_ascii_digit())
                || !ss.bytes().all(|b| b.is_ascii_digit())
            {
                return None;
            }
            let h: u64 = hh.parse().ok()?;
            let m: u64 = mm.parse().ok()?;
            let s: u64 = ss.parse().ok()?;
            if m >= 60 || s >= 60 {
                return None;
            }
            Some(h * 3600 + m * 60 + s)
        }
        _ => None,
    }
}

pub fn validate_chapters(chapters: &[ChapterItem]) -> Result<(), ValidationError> {
    if chapters.is_empty() {
        return Ok(());
    }
    let mut prev: Option<u64> = None;
    for (idx, chapter) in chapters.iter().enumerate() {
        let secs = parse_timestamp_seconds(&chapter.time)
            .ok_or_else(|| ValidationError::InvalidChapterTime(chapter.time.clone()))?;
        if idx == 0 && secs != 0 {
            return Err(ValidationError::ChapterMustStartAtZero);
        }
        if let Some(p) = prev {
            if secs <= p {
                return Err(ValidationError::ChaptersNotMonotonic);
            }
        }
        prev = Some(secs);
    }
    Ok(())
}

pub fn validate_external_url(raw: &str) -> Result<String, ValidationError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > URL_MAX_CHARS {
        return Err(ValidationError::InvalidUrl("length out of bounds".into()));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(ValidationError::InvalidUrl(
            "contains whitespace or control characters".into(),
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err(ValidationError::InvalidUrl(
            "only http:// and https:// URLs are allowed".into(),
        ));
    };
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..host_end];
    if host.is_empty() || host.starts_with('.') || host.contains('@') {
        return Err(ValidationError::InvalidUrl("invalid host".into()));
    }
    Ok(trimmed.to_string())
}

pub fn validate_date_opt(date: &Option<String>) -> Result<(), ValidationError> {
    let Some(raw) = date.as_deref() else {
        return Ok(());
    };
    let d = raw.trim();
    if d.is_empty() {
        return Ok(());
    }
    let bytes = d.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes
            .iter()
            .enumerate()
            .all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit())
    {
        return Err(ValidationError::InvalidDate(d.to_string()));
    }
    let month: u32 = d[5..7].parse().unwrap_or(0);
    let day: u32 = d[8..10].parse().unwrap_or(0);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return Err(ValidationError::InvalidDate(d.to_string()));
    }
    Ok(())
}

pub fn validate_project(project: &VideoProject) -> Result<(), ValidationError> {
    validate_id(&project.id)?;
    let title_trimmed = project.title.trim();
    if title_trimmed.is_empty() {
        return Err(ValidationError::EmptyTitle);
    }
    if title_trimmed.chars().count() > TITLE_MAX_CHARS {
        return Err(ValidationError::TitleTooLong);
    }
    if project.data.description.chars().count() > DESC_MAX_CHARS {
        return Err(ValidationError::DescriptionTooLong);
    }
    if count_tags_chars(&project.data.tags) > TAGS_MAX_CHARS {
        return Err(ValidationError::TagsTooLong);
    }
    validate_date_opt(&project.target_date)?;
    validate_chapters(&project.data.chapters)?;
    for shot in &project.plan.shots {
        if !matches!(shot.kind.as_str(), "a-cam" | "b-roll" | "screen" | "gfx") {
            return Err(ValidationError::InvalidShotKind(shot.kind.clone()));
        }
    }
    for link in &project.data.references {
        validate_external_url(&link.url)?;
    }
    Ok(())
}

pub fn sanitize_filename(raw: &str) -> String {
    if raw
        .chars()
        .all(|c| c == '.' || c.is_whitespace() || c.is_control())
    {
        return "unnamed-asset".to_string();
    }
    let mut cleaned = String::with_capacity(raw.len().min(FILENAME_MAX_CHARS));
    for ch in raw.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }
    // Strip path traversal patterns and leading/trailing dots/spaces
    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "_");
    }
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        return "unnamed-asset".to_string();
    }
    trimmed.chars().take(FILENAME_MAX_CHARS).collect()
}

/// Validates payload magic bytes and returns `(safe_mime, inline_safe)`.
/// Active browser content (HTML/SVG/XML/JS) is never marked `inline_safe`
/// so servers always return `Content-Disposition: attachment` + `nosniff`.
pub fn detect_and_validate_mime(
    bytes: &[u8],
    claimed_mime: &str,
    encrypted: bool,
) -> Result<(String, bool), ValidationError> {
    if bytes.is_empty() {
        return Err(ValidationError::InvalidFilePayload("empty file".into()));
    }

    if encrypted || bytes.starts_with(b"OBV1") {
        return Ok(("application/octet-stream".to_string(), false));
    }

    // Images
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Ok(("image/png".to_string(), true));
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Ok(("image/jpeg".to_string(), true));
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Ok(("image/webp".to_string(), true));
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Ok(("image/gif".to_string(), true));
    }

    // Video
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"qt  " {
            return Ok(("video/quicktime".to_string(), true));
        }
        if brand == b"M4A " || brand == b"M4B " {
            return Ok(("audio/mp4".to_string(), true));
        }
        return Ok(("video/mp4".to_string(), true));
    }
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        let mime = if claimed_mime.to_ascii_lowercase().starts_with("audio/") {
            "audio/webm"
        } else {
            "video/webm"
        };
        return Ok((mime.to_string(), true));
    }

    // Audio
    if bytes.starts_with(b"ID3")
        || (bytes.len() >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0)
    {
        return Ok(("audio/mpeg".to_string(), true));
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        return Ok(("audio/wav".to_string(), true));
    }
    if bytes.starts_with(b"OggS") {
        return Ok(("audio/ogg".to_string(), true));
    }
    if bytes.starts_with(b"fLaC") {
        return Ok(("audio/flac".to_string(), true));
    }

    // PDF (forced attachment for browser hardening)
    if bytes.starts_with(b"%PDF-") {
        return Ok(("application/pdf".to_string(), false));
    }

    // Text inspection: detect HTML/SVG/XML and force download-only
    if let Ok(text) = std::str::from_utf8(bytes) {
        let sample = text.trim_start().to_ascii_lowercase();
        let is_active_markup = sample.starts_with("<!doctype html")
            || sample.starts_with("<html")
            || sample.starts_with("<script")
            || sample.starts_with("<svg")
            || (sample.starts_with("<?xml") && sample.contains("<svg"))
            || claimed_mime.to_ascii_lowercase().contains("html")
            || claimed_mime.to_ascii_lowercase().contains("svg");
        if is_active_markup {
            return Ok(("application/octet-stream".to_string(), false));
        }
        let lower_claimed = claimed_mime.to_ascii_lowercase();
        if lower_claimed == "text/markdown" || lower_claimed == "text/x-markdown" {
            return Ok(("text/markdown; charset=utf-8".to_string(), true));
        }
        if lower_claimed == "application/json"
            && (sample.starts_with('{') || sample.starts_with('['))
        {
            return Ok(("application/json; charset=utf-8".to_string(), true));
        }
        if !bytes.contains(&0) {
            return Ok(("text/plain; charset=utf-8".to_string(), true));
        }
    }

    // Generic binary allowed only as forced download
    Ok(("application/octet-stream".to_string(), false))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::*;

    fn base_project() -> VideoProject {
        VideoProject {
            id: "vid-01".into(),
            title: "Build Obsidian Studio".into(),
            stage: Stage::Idea,
            format: VideoFormat::Long16x9,
            visibility: Visibility::Private,
            target_date: Some("2026-12-31".into()),
            priority: Priority::Normal,
            plan: PlanData::default(),
            data: VideoMetaData::default(),
            is_sample: false,
            created_at: "2026-12-25T00:00:00Z".into(),
            updated_at: "2026-12-25T00:00:00Z".into(),
        }
    }

    #[test]
    fn title_limit_enforced() {
        let mut p = base_project();
        p.title = "a".repeat(100);
        assert!(validate_project(&p).is_ok());
        p.title = "a".repeat(101);
        assert_eq!(validate_project(&p), Err(ValidationError::TitleTooLong));
    }

    #[test]
    fn tags_budget_enforced() {
        let mut p = base_project();
        p.data.tags = vec!["a".repeat(250), "b".repeat(249)]; // 250 + 1 + 249 = 500
        assert!(validate_project(&p).is_ok());
        p.data.tags.push("x".into());
        assert_eq!(validate_project(&p), Err(ValidationError::TagsTooLong));
    }

    #[test]
    fn chapters_require_zero_and_monotonic() {
        let mut p = base_project();
        p.data.chapters = vec![
            ChapterItem {
                id: "1".into(),
                time: "00:00".into(),
                title: "Intro".into(),
            },
            ChapterItem {
                id: "2".into(),
                time: "01:30".into(),
                title: "Build".into(),
            },
            ChapterItem {
                id: "3".into(),
                time: "1:02:05".into(),
                title: "Wrap".into(),
            },
        ];
        assert!(validate_project(&p).is_ok());

        p.data.chapters[0].time = "00:05".into();
        assert_eq!(
            validate_project(&p),
            Err(ValidationError::ChapterMustStartAtZero)
        );

        p.data.chapters[0].time = "00:00".into();
        p.data.chapters[2].time = "01:30".into();
        assert_eq!(
            validate_project(&p),
            Err(ValidationError::ChaptersNotMonotonic)
        );
    }

    #[test]
    fn url_rejects_xss_schemes() {
        assert!(validate_external_url("https://drive.google.com/file/d/abc").is_ok());
        assert!(validate_external_url("http://nas.local:8080/clip.mov").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("data:text/html,<script>").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("vbscript:msgbox(1)").is_err());
    }

    #[test]
    fn sanitize_filename_strips_traversal() {
        assert_eq!(sanitize_filename("../../etc/passwd"), "____etc_passwd");
        assert_eq!(sanitize_filename("thumb\x00.png"), "thumb_.png");
        assert_eq!(sanitize_filename("..."), "unnamed-asset");
    }

    #[test]
    fn magic_byte_mime_blocks_active_markup() {
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0];
        assert_eq!(
            detect_and_validate_mime(&png, "text/html", false).unwrap(),
            ("image/png".into(), true)
        );

        let html = b"<!DOCTYPE html><html><script>alert(1)</script></html>";
        assert_eq!(
            detect_and_validate_mime(html, "image/png", false).unwrap(),
            ("application/octet-stream".into(), false)
        );

        let svg = b"<svg onload=alert(1)></svg>";
        assert_eq!(
            detect_and_validate_mime(svg, "image/svg+xml", false).unwrap(),
            ("application/octet-stream".into(), false)
        );

        let obv = b"OBV1\x01\x02\x03\x04";
        assert_eq!(
            detect_and_validate_mime(obv, "image/png", false).unwrap(),
            ("application/octet-stream".into(), false)
        );
    }
}
