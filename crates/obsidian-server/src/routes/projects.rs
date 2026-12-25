use crate::middleware::AuthOwner;
use crate::AppState;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use obsidian_core::{validate_project, VideoProject};
use uuid::Uuid;

pub async fn list_projects(_owner: AuthOwner, State(state): State<AppState>) -> Response {
    match state.db.list_projects() {
        Ok(items) => Json(serde_json::json!({ "projects": items })).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn get_project(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    match state.db.get_project(&id) {
        Ok(Some(project)) => Json(project).into_response(),
        Ok(None) => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "project not found" })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn create_project(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Json(mut project): Json<VideoProject>,
) -> Response {
    let now = Utc::now().to_rfc3339();
    if project.id.trim().is_empty() {
        project.id = format!("vid-{}", Uuid::new_v4().simple());
    }
    if project.created_at.trim().is_empty() {
        project.created_at = now.clone();
    }
    project.updated_at = now;

    if let Err(err) = validate_project(&project) {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": err.to_string() })),
        )
            .into_response();
    }

    match state.db.upsert_project(&project) {
        Ok(()) => (StatusCode::CREATED, Json(project)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn update_project(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(mut project): Json<VideoProject>,
) -> Response {
    project.id = id.clone();
    let now = Utc::now().to_rfc3339();
    if let Ok(Some(existing)) = state.db.get_project(&id) {
        project.created_at = existing.created_at;
    } else if project.created_at.trim().is_empty() {
        project.created_at = now.clone();
    }
    project.updated_at = now;

    if let Err(err) = validate_project(&project) {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": err.to_string() })),
        )
            .into_response();
    }

    match state.db.upsert_project(&project) {
        Ok(()) => Json(project).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn delete_project(
    _owner: AuthOwner,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    match state.db.delete_project(&id) {
        Ok(true) => Json(serde_json::json!({ "deleted": true, "id": id })).into_response(),
        Ok(false) => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "project not found" })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}
