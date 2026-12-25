use axum::Json;

pub async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "status": "ok",
        "service": "obsidian-studio",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}
