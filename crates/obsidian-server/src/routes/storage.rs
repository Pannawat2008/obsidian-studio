use crate::middleware::AuthOwner;
use crate::AppState;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::Utc;
use obsidian_core::{
    compute_storage_stats, sanitize_filename, validate_external_url, validate_project, AssetKind,
    VaultExportBundle,
};
use std::collections::HashMap;

pub async fn get_stats(_owner: AuthOwner, State(state): State<AppState>) -> Response {
    let projects = match state.db.list_projects() {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };
    let assets = match state.db.list_all_assets() {
        Ok(a) => a,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };
    let referenced = state.db.list_referenced_hashes().unwrap_or_default();
    let orphans = state.blobs.scan_orphans(&referenced);

    let stats = compute_storage_stats(
        &projects,
        &assets,
        state.config.quota_bytes,
        orphans.count,
        orphans.bytes,
    );
    Json(stats).into_response()
}

pub async fn cleanup_orphans(_owner: AuthOwner, State(state): State<AppState>) -> Response {
    let referenced = match state.db.list_referenced_hashes() {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };
    let removed = state.blobs.cleanup_orphans(&referenced);
    Json(serde_json::json!({
        "removed_count": removed.count,
        "reclaimed_bytes": removed.bytes,
    }))
    .into_response()
}

pub async fn export_vault(_owner: AuthOwner, State(state): State<AppState>) -> Response {
    let projects = match state.db.list_projects() {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };
    let assets = match state.db.list_all_assets() {
        Ok(a) => a,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };

    let mut blobs = HashMap::new();
    for asset in &assets {
        if let Some(sha) = asset.sha256.as_deref() {
            if !blobs.contains_key(sha) {
                if let Ok(bytes) = state.blobs.read_all(sha) {
                    blobs.insert(sha.to_string(), STANDARD.encode(bytes));
                }
            }
        }
    }

    let bundle = VaultExportBundle {
        version: 1,
        exported_at: Utc::now().to_rfc3339(),
        encrypted: false,
        projects,
        assets,
        blobs,
    };
    Json(bundle).into_response()
}

pub async fn import_vault(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Json(bundle): Json<VaultExportBundle>,
) -> Response {
    if bundle.version != 1 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "unsupported vault bundle version" })),
        )
            .into_response();
    }

    let mut imported_projects = 0usize;
    let mut imported_assets = 0usize;
    let mut imported_blobs = 0usize;

    for project in &bundle.projects {
        if let Err(err) = validate_project(project) {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": format!("invalid project {}: {err}", project.id) })),
            )
                .into_response();
        }
        if let Err(e) = state.db.upsert_project(project) {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
        imported_projects += 1;
    }

    let mut hash_map: HashMap<String, String> = HashMap::new();
    for (orig_sha, b64) in &bundle.blobs {
        let Ok(raw) = STANDARD.decode(b64) else {
            continue;
        };
        if let Ok((actual_sha, _, dedup)) = state.blobs.put_bytes(&raw) {
            hash_map.insert(orig_sha.clone(), actual_sha);
            if !dedup {
                imported_blobs += 1;
            }
        }
    }

    for mut asset in bundle.assets {
        asset.name = sanitize_filename(&asset.name);
        if asset.kind == AssetKind::Link {
            if let Some(url) = asset.external_url.as_deref() {
                match validate_external_url(url) {
                    Ok(valid) => asset.external_url = Some(valid),
                    Err(_) => continue,
                }
            } else {
                continue;
            }
        } else if let Some(sha) = asset.sha256.as_ref() {
            if let Some(mapped) = hash_map.get(sha) {
                asset.sha256 = Some(mapped.clone());
            } else if !state.blobs.exists(sha) {
                continue;
            }
        }
        if state.db.insert_asset(&asset).is_ok() {
            imported_assets += 1;
        }
    }

    Json(serde_json::json!({
        "imported_projects": imported_projects,
        "imported_assets": imported_assets,
        "imported_blobs": imported_blobs,
    }))
    .into_response()
}
