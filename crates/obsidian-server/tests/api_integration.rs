use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use http_body_util::BodyExt;
use obsidian_server::config::AppConfig;
use obsidian_server::{build_router, AppState};
use std::path::PathBuf;
use tower::ServiceExt;
use uuid::Uuid;

fn make_test_app() -> (axum::Router, AppState, PathBuf) {
    let dir = std::env::temp_dir().join(format!("obsidian-test-{}", Uuid::new_v4()));
    let fe_dir = dir.join("frontend");
    std::fs::create_dir_all(&fe_dir).unwrap();
    std::fs::write(fe_dir.join("index.html"), "<!doctype html><html>ok</html>").unwrap();

    let cfg = AppConfig::for_tests(dir.clone(), fe_dir);
    let state = AppState::init(cfg).unwrap();
    let router = build_router(state.clone());
    (router, state, dir)
}

async fn json_body(res: axum::response::Response) -> serde_json::Value {
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

fn multipart_body(boundary: &str, kind: &str, filename: &str, mime: &str, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"kind\"\r\n\r\n{kind}\r\n")
            .as_bytes(),
    );
    out.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {mime}\r\n\r\n"
        )
        .as_bytes(),
    );
    out.extend_from_slice(data);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    out
}

#[tokio::test]
async fn full_api_security_and_storage_flow() {
    let (app, state, dir) = make_test_app();

    // 1. Health & strict security headers + CORS allowlist
    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/health")
                .header(header::ORIGIN, "https://pannawat2008.github.io")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        res.headers().get(header::X_CONTENT_TYPE_OPTIONS).unwrap(),
        "nosniff"
    );
    assert_eq!(res.headers().get(header::X_FRAME_OPTIONS).unwrap(), "DENY");
    assert_eq!(
        res.headers()
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .unwrap(),
        "https://pannawat2008.github.io"
    );
    assert_eq!(
        res.headers().get("cross-origin-resource-policy").unwrap(),
        "cross-origin"
    );

    // Blocked origin receives NO Access-Control-Allow-Origin
    let evil = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/health")
                .header(header::ORIGIN, "https://evil.example")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert!(evil
        .headers()
        .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        .is_none());
    assert_eq!(
        evil.headers().get("cross-origin-resource-policy").unwrap(),
        "same-site"
    );

    // 2. Protected route rejects unauthenticated access
    let unauth = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/projects")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

    // 3. One-time owner setup + second setup rejected with 409
    let setup_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/setup")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"passphrase":"StrongObsidianPass#1"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(setup_res.status(), StatusCode::OK);
    let set_cookie = setup_res
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(set_cookie.contains("HttpOnly"));
    assert!(set_cookie.contains("SameSite=Strict"));
    let cookie_pair = set_cookie.split(';').next().unwrap().to_string();
    let setup_json = json_body(setup_res).await;
    let token = setup_json["token"].as_str().unwrap().to_string();

    let setup_again = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/setup")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"passphrase":"AnotherStrongPassword"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(setup_again.status(), StatusCode::CONFLICT);

    // 4. Create project via Bearer token, fetch via HttpOnly cookie
    let bad_proj = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "id": "p-bad",
                        "title": "x".repeat(101),
                        "stage": "idea",
                        "format": "16:9",
                        "visibility": "private",
                        "priority": "normal",
                        "created_at": "",
                        "updated_at": ""
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_proj.status(), StatusCode::BAD_REQUEST);

    let proj_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "id": "vid-alpha",
                        "title": "Obsidian Test Video",
                        "stage": "script",
                        "format": "16:9",
                        "visibility": "private",
                        "priority": "high",
                        "plan": {
                            "hook": "Zero-fillet workspace.",
                            "script": "Full script.",
                            "shots": [{"id": "s1", "kind": "a-cam", "text": "Intro shot", "done": false}],
                            "checklist": [{"id": "c1", "text": "Thumb ready", "done": true}]
                        },
                        "data": {
                            "description": "Test desc",
                            "chapters": [
                                {"id": "ch1", "time": "00:00", "title": "Intro"},
                                {"id": "ch2", "time": "00:45", "title": "Demo"}
                            ],
                            "tags": ["rust", "youtube"],
                            "references": [{"id": "r1", "label": "Docs", "url": "https://example.com"}],
                            "notes": ""
                        },
                        "is_sample": false,
                        "created_at": "",
                        "updated_at": ""
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(proj_res.status(), StatusCode::CREATED);

    let list_cookie = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/projects")
                .header(header::COOKIE, &cookie_pair)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(list_cookie.status(), StatusCode::OK);
    let list_json = json_body(list_cookie).await;
    assert_eq!(list_json["projects"].as_array().unwrap().len(), 1);

    // 5. Reject javascript: link card
    let bad_link = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects/vid-alpha/assets")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"name":"evil","url":"javascript:alert(1)"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_link.status(), StatusCode::BAD_REQUEST);

    // 6. Upload PNG twice -> SHA-256 deduplication + path traversal filename sanitized
    let mut png_bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    png_bytes.extend_from_slice(b"0123456789ABCDEF0123456789ABCDEF");
    let boundary = "ObsidianBoundary99";
    let body1 = multipart_body(boundary, "thumb", "../../evil.png", "image/png", &png_bytes);
    let up1 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects/vid-alpha/assets")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body1))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(up1.status(), StatusCode::CREATED);
    let up1_json = json_body(up1).await;
    assert_eq!(up1_json["deduplicated"], false);
    assert_eq!(up1_json["asset"]["name"], "____evil.png");
    let asset_id = up1_json["asset"]["id"].as_str().unwrap().to_string();

    let body2 = multipart_body(boundary, "thumb", "copy.png", "image/png", &png_bytes);
    let up2 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects/vid-alpha/assets")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body2))
                .unwrap(),
        )
        .await
        .unwrap();
    let up2_json = json_body(up2).await;
    assert_eq!(up2_json["deduplicated"], true);

    // 7. HTML upload disguised as image/png -> forced download attachment + octet-stream
    let html = b"<!DOCTYPE html><html><script>alert(1)</script></html>";
    let html_body = multipart_body(boundary, "script", "bad.html", "image/png", html);
    let up_html = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects/vid-alpha/assets")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(html_body))
                .unwrap(),
        )
        .await
        .unwrap();
    let up_html_json = json_body(up_html).await;
    let html_id = up_html_json["asset"]["id"].as_str().unwrap().to_string();
    assert_eq!(
        up_html_json["asset"]["mime_type"],
        "application/octet-stream"
    );

    let html_blob = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/assets/{html_id}/blob"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert!(html_blob
        .headers()
        .get(header::CONTENT_DISPOSITION)
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("attachment;"));

    // 8. HTTP 206 Partial Content byte-range streaming
    let range_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/assets/{asset_id}/blob"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::RANGE, "bytes=8-15")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(range_res.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        range_res.headers().get(header::CONTENT_RANGE).unwrap(),
        &format!("bytes 8-15/{}", png_bytes.len())
    );
    let partial = range_res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&partial[..], &png_bytes[8..16]);

    // 9. Orphan blob detection & cleanup
    let _orphan = state
        .blobs
        .write_orphan_for_test(b"orphan-garbage-data")
        .unwrap();
    let stats_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/storage/stats")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let stats_json = json_body(stats_res).await;
    assert_eq!(stats_json["orphan_blob_count"], 1);

    let cleanup_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/storage/cleanup")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let cleanup_json = json_body(cleanup_res).await;
    assert_eq!(cleanup_json["removed_count"], 1);

    // 10. Vault export -> re-import into fresh server
    let export_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/vault/export")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let export_bytes = export_res.into_body().collect().await.unwrap().to_bytes();
    let bundle: serde_json::Value = serde_json::from_slice(&export_bytes).unwrap();
    assert_eq!(bundle["version"], 1);
    assert_eq!(bundle["projects"].as_array().unwrap().len(), 1);

    let (app2, _s2, dir2) = make_test_app();
    let s2_res = app2
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/setup")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"passphrase":"FreshVaultPassword#9"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    let token2 = json_body(s2_res).await["token"]
        .as_str()
        .unwrap()
        .to_string();
    let import_res = app2
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/vault/import")
                .header(header::AUTHORIZATION, format!("Bearer {token2}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(export_bytes))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(import_res.status(), StatusCode::OK);
    let imp_json = json_body(import_res).await;
    assert_eq!(imp_json["imported_projects"], 1);
    assert_eq!(imp_json["imported_assets"], 3);

    // 11. Login rate limiter enforces 429 after 10 bad attempts
    for _ in 0..10 {
        let r = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/auth/login")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("x-forwarded-for", "203.0.113.42")
                    .body(Body::from(r#"{"passphrase":"wrong-password"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }
    let blocked = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-forwarded-for", "203.0.113.42")
                .body(Body::from(r#"{"passphrase":"StrongObsidianPass#1"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);

    let _ = std::fs::remove_dir_all(dir);
    let _ = std::fs::remove_dir_all(dir2);
}

#[tokio::test]
async fn upload_quota_limit_enforced() {
    let (app, _state, dir) = make_test_app(); // quota = 1 MiB, max_upload = 512 KiB
    let s = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/setup")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"passphrase":"QuotaTestPassword1!"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    let token = json_body(s).await["token"].as_str().unwrap().to_string();

    app.clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/projects")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    r#"{"id":"q1","title":"Quota Proj","stage":"idea","format":"16:9","visibility":"private","priority":"normal","created_at":"","updated_at":""}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();

    // 3 unique ~400 KiB blobs -> 3rd should exceed 1 MiB quota and return 413
    for i in 0u8..3 {
        let mut payload = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, i];
        payload.resize(400 * 1024, i.wrapping_add(1));
        let body = multipart_body("QB", "thumb", &format!("f{i}.png"), "image/png", &payload);
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/projects/q1/assets")
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .header(header::CONTENT_TYPE, "multipart/form-data; boundary=QB")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        if i < 2 {
            assert_eq!(res.status(), StatusCode::CREATED);
        } else {
            assert_eq!(res.status(), StatusCode::PAYLOAD_TOO_LARGE);
        }
    }

    let _ = std::fs::remove_dir_all(dir);
}
