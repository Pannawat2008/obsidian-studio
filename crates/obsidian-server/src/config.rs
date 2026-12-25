use obsidian_core::generate_random_secret;
use std::env;
use std::fs;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub bind: SocketAddr,
    pub data_dir: PathBuf,
    pub frontend_dir: PathBuf,
    pub allowed_origins: Vec<String>,
    pub quota_bytes: u64,
    pub max_upload_bytes: u64,
    pub token_ttl_secs: i64,
    pub token_secret: [u8; 32],
    pub passphrase_hash: Option<String>,
    pub passphrase_plain: Option<String>,
    pub cookie_secure: bool,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        let bind_str = env::var("OBSIDIAN_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into());
        let bind: SocketAddr = bind_str
            .parse()
            .map_err(|e| format!("invalid OBSIDIAN_BIND '{bind_str}': {e}"))?;

        let data_dir =
            PathBuf::from(env::var("OBSIDIAN_DATA_DIR").unwrap_or_else(|_| "./data".into()));
        let frontend_dir = PathBuf::from(
            env::var("OBSIDIAN_FRONTEND_DIR").unwrap_or_else(|_| "./frontend".into()),
        );

        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("failed to create data dir {}: {e}", data_dir.display()))?;

        let allowed_origins = env::var("OBSIDIAN_ALLOWED_ORIGINS")
            .unwrap_or_else(|_| "https://pannawat2008.github.io".into())
            .split(',')
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty() && s != "*")
            .collect();

        let quota_mb: u64 = env::var("OBSIDIAN_QUOTA_MB")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(2048);
        let max_upload_mb: u64 = env::var("OBSIDIAN_MAX_UPLOAD_MB")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(250);
        let token_ttl_secs: i64 = env::var("OBSIDIAN_TOKEN_TTL_SECS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(86_400 * 7);

        let token_secret = load_or_create_secret(&data_dir)?;

        let passphrase_hash = env::var("OBSIDIAN_PASSPHRASE_HASH")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let passphrase_plain = env::var("OBSIDIAN_PASSPHRASE")
            .ok()
            .filter(|v| !v.is_empty());

        let cookie_secure = env::var("OBSIDIAN_COOKIE_SECURE")
            .map(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(false);

        Ok(Self {
            bind,
            data_dir,
            frontend_dir,
            allowed_origins,
            quota_bytes: quota_mb.saturating_mul(1024 * 1024),
            max_upload_bytes: max_upload_mb.saturating_mul(1024 * 1024),
            token_ttl_secs,
            token_secret,
            passphrase_hash,
            passphrase_plain,
            cookie_secure,
        })
    }

    pub fn for_tests(data_dir: PathBuf, frontend_dir: PathBuf) -> Self {
        Self {
            bind: "127.0.0.1:0".parse().unwrap(),
            data_dir,
            frontend_dir,
            allowed_origins: vec!["https://pannawat2008.github.io".into()],
            quota_bytes: 1024 * 1024, // 1 MiB for quota tests
            max_upload_bytes: 512 * 1024,
            token_ttl_secs: 3600,
            token_secret: generate_random_secret(),
            passphrase_hash: None,
            passphrase_plain: None,
            cookie_secure: false,
        }
    }
}

fn load_or_create_secret(data_dir: &Path) -> Result<[u8; 32], String> {
    if let Ok(hex_secret) = env::var("OBSIDIAN_TOKEN_SECRET") {
        let trimmed = hex_secret.trim();
        if !trimmed.is_empty() {
            let bytes = hex::decode(trimmed)
                .map_err(|_| "OBSIDIAN_TOKEN_SECRET must be 64 hex characters".to_string())?;
            if bytes.len() != 32 {
                return Err("OBSIDIAN_TOKEN_SECRET must decode to exactly 32 bytes".into());
            }
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&bytes);
            return Ok(arr);
        }
    }

    let key_path = data_dir.join(".secret_key");
    if key_path.exists() {
        let contents = fs::read_to_string(&key_path)
            .map_err(|e| format!("failed to read {}: {e}", key_path.display()))?;
        let bytes = hex::decode(contents.trim())
            .map_err(|_| format!("invalid hex in {}", key_path.display()))?;
        if bytes.len() == 32 {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&bytes);
            return Ok(arr);
        }
    }

    let arr = generate_random_secret();
    let encoded = hex::encode(arr);
    fs::write(&key_path, encoded)
        .map_err(|e| format!("failed to write {}: {e}", key_path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&key_path, fs::Permissions::from_mode(0o600));
    }
    Ok(arr)
}
