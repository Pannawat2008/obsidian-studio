use argon2::password_hash::rand_core::{OsRng, RngCore};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use thiserror::Error;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum SecurityError {
    #[error("passphrase must be at least 8 characters")]
    WeakPassphrase,
    #[error("failed to hash passphrase")]
    HashFailure,
    #[error("invalid token format")]
    InvalidToken,
    #[error("invalid token signature")]
    BadSignature,
    #[error("token expired")]
    Expired,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenClaims {
    pub sub: String,
    pub iat: i64,
    pub exp: i64,
    pub jti: String,
}

pub fn generate_random_secret() -> [u8; 32] {
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    key
}

pub fn hash_passphrase(passphrase: &str) -> Result<String, SecurityError> {
    if passphrase.chars().count() < 8 {
        return Err(SecurityError::WeakPassphrase);
    }
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    argon2
        .hash_password(passphrase.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| SecurityError::HashFailure)
}

pub fn verify_passphrase(passphrase: &str, encoded_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(encoded_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(passphrase.as_bytes(), &parsed)
        .is_ok()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn issue_token(secret: &[u8], ttl_secs: i64) -> Result<String, SecurityError> {
    let now = Utc::now().timestamp();
    let claims = TokenClaims {
        sub: "owner".to_string(),
        iat: now,
        exp: now.saturating_add(ttl_secs.max(60)),
        jti: Uuid::new_v4().to_string(),
    };
    let payload_json = serde_json::to_vec(&claims).map_err(|_| SecurityError::InvalidToken)?;
    let payload_b64 = URL_SAFE_NO_PAD.encode(payload_json);

    let mut mac = HmacSha256::new_from_slice(secret).map_err(|_| SecurityError::InvalidToken)?;
    mac.update(payload_b64.as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());

    Ok(format!("{payload_b64}.{sig_b64}"))
}

pub fn verify_token(
    secret: &[u8],
    token: &str,
    now_unix: i64,
) -> Result<TokenClaims, SecurityError> {
    let (payload_b64, sig_b64) = token.split_once('.').ok_or(SecurityError::InvalidToken)?;
    if payload_b64.is_empty() || sig_b64.is_empty() || sig_b64.contains('.') {
        return Err(SecurityError::InvalidToken);
    }

    let provided_sig = URL_SAFE_NO_PAD
        .decode(sig_b64)
        .map_err(|_| SecurityError::InvalidToken)?;

    let mut mac = HmacSha256::new_from_slice(secret).map_err(|_| SecurityError::InvalidToken)?;
    mac.update(payload_b64.as_bytes());
    let expected_sig = mac.finalize().into_bytes();

    if provided_sig.len() != expected_sig.len()
        || !bool::from(provided_sig.as_slice().ct_eq(expected_sig.as_slice()))
    {
        return Err(SecurityError::BadSignature);
    }

    let payload_bytes = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| SecurityError::InvalidToken)?;
    let claims: TokenClaims =
        serde_json::from_slice(&payload_bytes).map_err(|_| SecurityError::InvalidToken)?;

    if claims.exp <= now_unix || claims.sub != "owner" {
        return Err(SecurityError::Expired);
    }
    Ok(claims)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2id_roundtrip_and_weak_rejection() {
        assert_eq!(hash_passphrase("short"), Err(SecurityError::WeakPassphrase));
        let encoded = hash_passphrase("ObsidianVault#2026").unwrap();
        assert!(encoded.starts_with("$argon2id$"));
        assert!(verify_passphrase("ObsidianVault#2026", &encoded));
        assert!(!verify_passphrase("wrong-password", &encoded));
    }

    #[test]
    fn hmac_token_verify_tamper_and_expiry() {
        let secret = generate_random_secret();
        let token = issue_token(&secret, 3600).unwrap();
        let now = Utc::now().timestamp();
        let claims = verify_token(&secret, &token, now).unwrap();
        assert_eq!(claims.sub, "owner");

        assert_eq!(
            verify_token(&secret, &token, now + 4000),
            Err(SecurityError::Expired)
        );

        let wrong_secret = generate_random_secret();
        assert_eq!(
            verify_token(&wrong_secret, &token, now),
            Err(SecurityError::BadSignature)
        );

        let tampered = format!("{}a", &token[..token.len() - 1]);
        assert!(verify_token(&secret, &tampered, now).is_err());
    }

    #[test]
    fn sha256_matches_known_vector() {
        assert_eq!(
            sha256_hex(b"obsidian"),
            "4e2295dd929e424aa1afde7049924cb231f451c9884d7915ae33690b73b227ec"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
