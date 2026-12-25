pub mod blob_store;
pub mod config;
pub mod db;
pub mod middleware;
pub mod routes;

use axum::extract::DefaultBodyLimit;
use axum::http::header::{
    ACCEPT_RANGES, AUTHORIZATION, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE,
    RANGE,
};
use axum::http::{HeaderValue, Method};
use axum::routing::{delete, get, post};
use axum::Router;
use blob_store::BlobStore;
use config::AppConfig;
use db::Database;
use middleware::{security_headers_middleware, LoginRateLimiter};
use obsidian_core::hash_passphrase;
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;
use tower_http::trace::TraceLayer;

#[derive(Clone)]
pub struct AppState {
    pub config: AppConfig,
    pub db: Database,
    pub blobs: BlobStore,
    pub login_limiter: LoginRateLimiter,
}

impl AppState {
    pub fn init(config: AppConfig) -> Result<Self, String> {
        let db = Database::open(&config.data_dir.join("obsidian.db"))
            .map_err(|e| format!("failed to open sqlite db: {e}"))?;
        let blobs = BlobStore::new(&config.data_dir)?;

        if let Some(ref prehashed) = config.passphrase_hash {
            db.set_owner_hash(prehashed)?;
        } else if let Some(ref plain) = config.passphrase_plain {
            if db.get_owner_hash()?.is_none() {
                let hash = hash_passphrase(plain).map_err(|e| format!("passphrase error: {e}"))?;
                db.set_owner_hash_if_empty(&hash)?;
            }
        }

        Ok(Self {
            config,
            db,
            blobs,
            login_limiter: LoginRateLimiter::default(),
        })
    }
}

pub fn build_router(state: AppState) -> Router {
    let allowed_origins: Vec<HeaderValue> = state
        .config
        .allowed_origins
        .iter()
        .filter_map(|o| HeaderValue::from_str(o).ok())
        .collect();

    let cors = if allowed_origins.is_empty() {
        CorsLayer::new()
    } else {
        CorsLayer::new()
            .allow_origin(allowed_origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([AUTHORIZATION, CONTENT_TYPE, RANGE])
            .expose_headers([
                CONTENT_RANGE,
                ACCEPT_RANGES,
                CONTENT_LENGTH,
                CONTENT_DISPOSITION,
            ])
            .allow_credentials(true)
    };

    let body_limit = (state.config.max_upload_bytes as usize).saturating_add(1024 * 1024);
    let serve_frontend =
        ServeDir::new(&state.config.frontend_dir).append_index_html_on_directories(true);

    let api = Router::new()
        .route("/health", get(routes::health::health))
        .route("/auth/status", get(routes::auth::status))
        .route("/auth/setup", post(routes::auth::setup))
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/logout", post(routes::auth::logout))
        .route(
            "/projects",
            get(routes::projects::list_projects).post(routes::projects::create_project),
        )
        .route(
            "/projects/{id}",
            get(routes::projects::get_project)
                .put(routes::projects::update_project)
                .delete(routes::projects::delete_project),
        )
        .route(
            "/projects/{id}/assets",
            get(routes::assets::list_project_assets).post(routes::assets::create_asset),
        )
        .route("/assets/{id}/blob", get(routes::assets::get_asset_blob))
        .route("/assets/{id}", delete(routes::assets::delete_asset))
        .route("/storage/stats", get(routes::storage::get_stats))
        .route("/storage/cleanup", post(routes::storage::cleanup_orphans))
        .route("/vault/export", get(routes::storage::export_vault))
        .route("/vault/import", post(routes::storage::import_vault));

    Router::new()
        .nest("/api/v1", api)
        .fallback_service(serve_frontend)
        .layer(DefaultBodyLimit::max(body_limit))
        .layer(cors)
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            security_headers_middleware,
        ))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
