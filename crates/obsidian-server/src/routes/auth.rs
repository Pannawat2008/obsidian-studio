use crate::middleware::{client_key_from_request, extract_valid_token, SESSION_COOKIE_NAME};
use crate::AppState;
use axum::extract::State;
use axum::http::header::{self, HeaderMap, HeaderValue};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use obsidian_core::{hash_passphrase, issue_token, verify_passphrase};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct PassphrasePayload {
    pub passphrase: String,
}

fn build_session_cookie(token: &str, max_age: i64, secure: bool) -> String {
    let sec = if secure { "; Secure" } else { "" };
    format!(
        "{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={max_age}{sec}"
    )
}

fn build_clear_cookie(secure: bool) -> String {
    let sec = if secure { "; Secure" } else { "" };
    format!("{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0{sec}")
}

pub async fn status(State(state): State<AppState>, parts: Parts) -> Response {
    let configured = state.db.get_owner_hash().ok().flatten().is_some();
    let authenticated = extract_valid_token(&parts, &state.config.token_secret).is_some();
    Json(serde_json::json!({
        "configured": configured,
        "authenticated": authenticated,
    }))
    .into_response()
}

pub async fn setup(
    State(state): State<AppState>,
    Json(payload): Json<PassphrasePayload>,
) -> Response {
    let existing = match state.db.get_owner_hash() {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
                .into_response();
        }
    };
    if existing.is_some() {
        return (
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": "owner passphrase already configured" })),
        )
            .into_response();
    }

    let hash = match hash_passphrase(&payload.passphrase) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    match state.db.set_owner_hash_if_empty(&hash) {
        Ok(true) => {}
        Ok(false) => {
            return (
                StatusCode::CONFLICT,
                Json(serde_json::json!({ "error": "owner passphrase already configured" })),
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

    issue_auth_response(&state)
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<PassphrasePayload>,
) -> Response {
    let client_key = client_key_from_request(&headers);
    if !state.login_limiter.check_and_record(&client_key) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({ "error": "too many login attempts; try again later" })),
        )
            .into_response();
    }

    let stored_hash = match state.db.get_owner_hash() {
        Ok(Some(h)) => h,
        Ok(None) => {
            return (
                StatusCode::PRECONDITION_REQUIRED,
                Json(serde_json::json!({ "error": "owner passphrase not configured yet" })),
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

    if !verify_passphrase(&payload.passphrase, &stored_hash) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "invalid passphrase" })),
        )
            .into_response();
    }

    state.login_limiter.clear(&client_key);
    issue_auth_response(&state)
}

pub async fn logout(State(state): State<AppState>) -> Response {
    let mut res = Json(serde_json::json!({ "ok": true })).into_response();
    if let Ok(val) = HeaderValue::from_str(&build_clear_cookie(state.config.cookie_secure)) {
        res.headers_mut().insert(header::SET_COOKIE, val);
    }
    res
}

fn issue_auth_response(state: &AppState) -> Response {
    let token = match issue_token(&state.config.token_secret, state.config.token_ttl_secs) {
        Ok(t) => t,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };
    let mut res = Json(serde_json::json!({
        "token": token,
        "expires_in": state.config.token_ttl_secs,
    }))
    .into_response();
    if let Ok(val) = HeaderValue::from_str(&build_session_cookie(
        &token,
        state.config.token_ttl_secs,
        state.config.cookie_secure,
    )) {
        res.headers_mut().insert(header::SET_COOKIE, val);
    }
    res
}
