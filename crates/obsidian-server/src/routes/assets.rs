use crate::blob_store::parse_byte_range;
use crate::middleware::AuthOwner;
use crate::AppState;
use axum::body::Body;
use axum::extract::{Multipart, Path, Request, State};
use axum::http::header::{self, HeaderValue};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use obsidian_core::{
    detect_and_validate_mime, sanitize_filename, validate_external_url, AssetKind, AssetRecord,
};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
pub struct CreateLinkAssetRequest {
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub id: Option<String>,
}

pub async fn list_project_assets(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(project_id): Path<String>,
) -> Response {
    match state.db.list_project_assets(&project_id) {
        Ok(assets) => Json(serde_json::json!({ "assets": assets })).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn create_asset(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(project_id): Path<String>,
    req: Request,
) -> Response {
    // Verify parent project exists
    match state.db.get_project(&project_id) {
        Ok(Some(_)) => {}
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({ "error": "project not found" })),
            )
                .into_response();
        }
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    }

    let content_type = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    if content_type.starts_with("application/json") {
        let body_bytes = match axum::body::to_bytes(req.into_body(), 64 * 1024).await {
            Ok(b) => b,
            Err(_) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": "invalid JSON body" })),
                )
                    .into_response();
            }
        };
        let payload: CreateLinkAssetRequest = match serde_json::from_slice(&body_bytes) {
            Ok(p) => p,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": e.to_string() })),
                )
                    .into_response();
            }
        };
        return save_link_asset(&state, &project_id, payload);
    }

    if !content_type.starts_with("multipart/form-data") {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Json(
                serde_json::json!({ "error": "expected multipart/form-data or application/json" }),
            ),
        )
            .into_response();
    }

    // Reconstruct Multipart extractor from request
    use axum::extract::FromRequest;
    let mut multipart = match Multipart::from_request(req, &state).await {
        Ok(m) => m,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    let mut kind_str = String::new();
    let mut custom_name: Option<String> = None;
    let mut asset_id: Option<String> = None;
    let mut encrypted = false;
    let mut claimed_mime = String::from("application/octet-stream");
    let mut file_name = String::from("unnamed-asset");
    let mut file_bytes: Option<Vec<u8>> = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        let field_name = field.name().unwrap_or("").to_string();
        match field_name.as_str() {
            "kind" => {
                kind_str = field.text().await.unwrap_or_default();
            }
            "name" => {
                let t = field.text().await.unwrap_or_default();
                if !t.trim().is_empty() {
                    custom_name = Some(t);
                }
            }
            "id" => {
                let t = field.text().await.unwrap_or_default();
                if !t.trim().is_empty() {
                    asset_id = Some(t);
                }
            }
            "encrypted" => {
                let t = field.text().await.unwrap_or_default();
                encrypted = matches!(t.to_ascii_lowercase().as_str(), "1" | "true" | "yes");
            }
            "file" => {
                if let Some(fname) = field.file_name() {
                    file_name = fname.to_string();
                }
                if let Some(ct) = field.content_type() {
                    claimed_mime = ct.to_string();
                }
                let data = match field.bytes().await {
                    Ok(b) => b,
                    Err(e) => {
                        return (
                            StatusCode::BAD_REQUEST,
                            Json(
                                serde_json::json!({ "error": format!("upload read failed: {e}") }),
                            ),
                        )
                            .into_response();
                    }
                };
                if data.len() as u64 > state.config.max_upload_bytes {
                    return (
                        StatusCode::PAYLOAD_TOO_LARGE,
                        Json(serde_json::json!({ "error": "file exceeds max upload limit" })),
                    )
                        .into_response();
                }
                file_bytes = Some(data.to_vec());
            }
            _ => {}
        }
    }

    let Some(bytes) = file_bytes else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "missing 'file' multipart field" })),
        )
            .into_response();
    };

    let (safe_mime, _inline_safe) = match detect_and_validate_mime(&bytes, &claimed_mime, encrypted)
    {
        Ok(res) => res,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    // Enforce quota before writing blob (taking deduplication into account)
    let incoming_sha = obsidian_core::sha256_hex(&bytes);
    let blob_already_exists = state.blobs.exists(&incoming_sha);
    let used_bytes = state.db.total_used_bytes().unwrap_or(0);
    if !blob_already_exists
        && used_bytes.saturating_add(bytes.len() as u64) > state.config.quota_bytes
    {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({ "error": "storage quota exceeded" })),
        )
            .into_response();
    }

    let (sha, size_bytes, deduplicated) = match state.blobs.put_bytes(&bytes) {
        Ok(res) => res,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };

    let inferred_kind = AssetKind::parse(&kind_str.to_ascii_lowercase()).unwrap_or_else(|| {
        if safe_mime.starts_with("image/") {
            AssetKind::Thumb
        } else if safe_mime.starts_with("video/") {
            AssetKind::Video
        } else if safe_mime.starts_with("audio/") {
            AssetKind::Audio
        } else {
            AssetKind::Script
        }
    });

    let safe_name = sanitize_filename(custom_name.as_deref().unwrap_or(&file_name));
    let id = asset_id
        .filter(|s| obsidian_core::validation::validate_id(s).is_ok())
        .unwrap_or_else(|| format!("ast-{}", Uuid::new_v4().simple()));

    let asset = AssetRecord {
        id,
        project_id,
        kind: inferred_kind,
        name: safe_name,
        mime_type: safe_mime,
        size_bytes,
        sha256: Some(sha),
        external_url: None,
        encrypted: encrypted || bytes.starts_with(b"OBV1"),
        created_at: Utc::now().to_rfc3339(),
    };

    if let Err(e) = state.db.insert_asset(&asset) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response();
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "asset": asset,
            "deduplicated": deduplicated,
        })),
    )
        .into_response()
}

fn save_link_asset(
    state: &AppState,
    project_id: &str,
    payload: CreateLinkAssetRequest,
) -> Response {
    let valid_url = match validate_external_url(&payload.url) {
        Ok(u) => u,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };
    let safe_name = sanitize_filename(if payload.name.trim().is_empty() {
        "external-link"
    } else {
        payload.name.trim()
    });
    let id = payload
        .id
        .filter(|s| obsidian_core::validation::validate_id(s).is_ok())
        .unwrap_or_else(|| format!("ast-{}", Uuid::new_v4().simple()));

    let asset = AssetRecord {
        id,
        project_id: project_id.to_string(),
        kind: AssetKind::Link,
        name: safe_name,
        mime_type: "text/uri-list".into(),
        size_bytes: 0,
        sha256: None,
        external_url: Some(valid_url),
        encrypted: false,
        created_at: Utc::now().to_rfc3339(),
    };

    if let Err(e) = state.db.insert_asset(&asset) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response();
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "asset": asset,
            "deduplicated": false,
        })),
    )
        .into_response()
}

pub async fn get_asset_blob(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(id): Path<String>,
    req: Request,
) -> Response {
    let asset = match state.db.get_asset(&id) {
        Ok(Some(a)) => a,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({ "error": "asset not found" })),
            )
                .into_response();
        }
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };

    let Some(sha) = asset.sha256.as_deref() else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "external link asset has no stored blob" })),
        )
            .into_response();
    };

    let total = match state.blobs.blob_size(sha) {
        Ok(sz) => sz,
        Err(e) => {
            return (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };

    let is_inline_safe = !asset.encrypted
        && (asset.mime_type.starts_with("image/")
            || asset.mime_type.starts_with("video/")
            || asset.mime_type.starts_with("audio/")
            || asset.mime_type.starts_with("text/plain")
            || asset.mime_type.starts_with("text/markdown")
            || asset.mime_type.starts_with("application/json"));

    let disposition_type = if is_inline_safe {
        "inline"
    } else {
        "attachment"
    };
    let safe_fname = sanitize_filename(&asset.name).replace('"', "_");
    let content_disp = format!("{disposition_type}; filename=\"{safe_fname}\"");

    if let Some(range_hdr) = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(byte_range) = parse_byte_range(range_hdr, total) {
            let chunk = match state.blobs.read_range(sha, byte_range) {
                Ok(c) => c,
                Err(e) => {
                    return (
                        StatusCode::RANGE_NOT_SATISFIABLE,
                        Json(serde_json::json!({ "error": e })),
                    )
                        .into_response();
                }
            };
            let chunk_len = chunk.len();
            let mut res = Response::new(Body::from(chunk));
            *res.status_mut() = StatusCode::PARTIAL_CONTENT;
            let h = res.headers_mut();
            if let Ok(v) = HeaderValue::from_str(&asset.mime_type) {
                h.insert(header::CONTENT_TYPE, v);
            }
            if let Ok(v) = HeaderValue::from_str(&content_disp) {
                h.insert(header::CONTENT_DISPOSITION, v);
            }
            if let Ok(v) = HeaderValue::from_str(&format!(
                "bytes {}-{}/{}",
                byte_range.start, byte_range.end, total
            )) {
                h.insert(header::CONTENT_RANGE, v);
            }
            if let Ok(v) = HeaderValue::from_str(&chunk_len.to_string()) {
                h.insert(header::CONTENT_LENGTH, v);
            }
            h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            return res;
        }
        let mut res = Response::new(Body::empty());
        *res.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
        if let Ok(v) = HeaderValue::from_str(&format!("bytes */{total}")) {
            res.headers_mut().insert(header::CONTENT_RANGE, v);
        }
        return res;
    }

    let bytes = match state.blobs.read_all(sha) {
        Ok(b) => b,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };

    let mut res = Response::new(Body::from(bytes));
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&asset.mime_type) {
        h.insert(header::CONTENT_TYPE, v);
    }
    if let Ok(v) = HeaderValue::from_str(&content_disp) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    if let Ok(v) = HeaderValue::from_str(&total.to_string()) {
        h.insert(header::CONTENT_LENGTH, v);
    }
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    res
}

pub async fn delete_asset(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    match state.db.delete_asset(&id) {
        Ok(Some(_)) => Json(serde_json::json!({ "deleted": true, "id": id })).into_response(),
        Ok(None) => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "asset not found" })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}
