use obsidian_core::{
    AssetKind, AssetRecord, PlanData, Priority, Stage, VideoFormat, VideoMetaData, VideoProject,
    Visibility,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex};

const OWNER_HASH_KEY: &str = "owner_passphrase_hash";

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(db_path: &Path) -> Result<Self, rusqlite::Error> {
        let conn = Connection::open(db_path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS kv_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                stage TEXT NOT NULL,
                format TEXT NOT NULL,
                visibility TEXT NOT NULL,
                target_date TEXT,
                priority TEXT NOT NULL,
                plan_json TEXT NOT NULL,
                data_json TEXT NOT NULL,
                is_sample INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS assets (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                sha256 TEXT,
                external_url TEXT,
                encrypted INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_assets_project_id ON assets(project_id);
            CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);
            ",
        )?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn get_owner_hash(&self) -> Result<Option<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.query_row(
            "SELECT value FROM kv_meta WHERE key = ?1",
            params![OWNER_HASH_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn set_owner_hash_if_empty(&self, hash: &str) -> Result<bool, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let changed = conn
            .execute(
                "INSERT OR IGNORE INTO kv_meta (key, value) VALUES (?1, ?2)",
                params![OWNER_HASH_KEY, hash],
            )
            .map_err(|e| e.to_string())?;
        Ok(changed > 0)
    }

    pub fn set_owner_hash(&self, hash: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO kv_meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![OWNER_HASH_KEY, hash],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_projects(&self) -> Result<Vec<VideoProject>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, stage, format, visibility, target_date, priority,
                        plan_json, data_json, is_sample, created_at, updated_at
                 FROM projects
                 ORDER BY updated_at DESC, created_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], map_project_row)
            .map_err(|e| e.to_string())?;

        let mut items = Vec::new();
        for row in rows {
            items.push(row.map_err(|e| e.to_string())?);
        }
        Ok(items)
    }

    pub fn get_project(&self, id: &str) -> Result<Option<VideoProject>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.query_row(
            "SELECT id, title, stage, format, visibility, target_date, priority,
                    plan_json, data_json, is_sample, created_at, updated_at
             FROM projects WHERE id = ?1",
            params![id],
            map_project_row,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn upsert_project(&self, project: &VideoProject) -> Result<(), String> {
        let plan_json = serde_json::to_string(&project.plan).map_err(|e| e.to_string())?;
        let data_json = serde_json::to_string(&project.data).map_err(|e| e.to_string())?;
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO projects (
                id, title, stage, format, visibility, target_date, priority,
                plan_json, data_json, is_sample, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                stage = excluded.stage,
                format = excluded.format,
                visibility = excluded.visibility,
                target_date = excluded.target_date,
                priority = excluded.priority,
                plan_json = excluded.plan_json,
                data_json = excluded.data_json,
                is_sample = excluded.is_sample,
                updated_at = excluded.updated_at",
            params![
                project.id,
                project.title,
                project.stage.as_str(),
                project.format.as_str(),
                project.visibility.as_str(),
                project.target_date,
                project.priority.as_str(),
                plan_json,
                data_json,
                i32::from(project.is_sample),
                project.created_at,
                project.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_project(&self, id: &str) -> Result<bool, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let changed = conn
            .execute("DELETE FROM projects WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(changed > 0)
    }

    pub fn list_all_assets(&self) -> Result<Vec<AssetRecord>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, kind, name, mime_type, size_bytes,
                        sha256, external_url, encrypted, created_at
                 FROM assets
                 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_asset_row)
            .map_err(|e| e.to_string())?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row.map_err(|e| e.to_string())?);
        }
        Ok(items)
    }

    pub fn list_project_assets(&self, project_id: &str) -> Result<Vec<AssetRecord>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, kind, name, mime_type, size_bytes,
                        sha256, external_url, encrypted, created_at
                 FROM assets
                 WHERE project_id = ?1
                 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![project_id], map_asset_row)
            .map_err(|e| e.to_string())?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row.map_err(|e| e.to_string())?);
        }
        Ok(items)
    }

    pub fn get_asset(&self, id: &str) -> Result<Option<AssetRecord>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.query_row(
            "SELECT id, project_id, kind, name, mime_type, size_bytes,
                    sha256, external_url, encrypted, created_at
             FROM assets WHERE id = ?1",
            params![id],
            map_asset_row,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn insert_asset(&self, asset: &AssetRecord) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO assets (
                id, project_id, kind, name, mime_type, size_bytes,
                sha256, external_url, encrypted, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(id) DO UPDATE SET
                kind = excluded.kind,
                name = excluded.name,
                mime_type = excluded.mime_type,
                size_bytes = excluded.size_bytes,
                sha256 = excluded.sha256,
                external_url = excluded.external_url,
                encrypted = excluded.encrypted",
            params![
                asset.id,
                asset.project_id,
                asset.kind.as_str(),
                asset.name,
                asset.mime_type,
                asset.size_bytes as i64,
                asset.sha256,
                asset.external_url,
                i32::from(asset.encrypted),
                asset.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_asset(&self, id: &str) -> Result<Option<AssetRecord>, String> {
        let existing = self.get_asset(id)?;
        let Some(asset) = existing else {
            return Ok(None);
        };
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        conn.execute("DELETE FROM assets WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(Some(asset))
    }

    pub fn list_referenced_hashes(&self) -> Result<HashSet<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare("SELECT DISTINCT sha256 FROM assets WHERE sha256 IS NOT NULL AND sha256 != ''")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut set = HashSet::new();
        for row in rows {
            set.insert(row.map_err(|e| e.to_string())?);
        }
        Ok(set)
    }

    pub fn total_used_bytes(&self) -> Result<u64, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "db lock poisoned".to_string())?;
        let total: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(size_bytes), 0) FROM assets WHERE kind != 'link'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(total.max(0) as u64)
    }
}

fn map_project_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<VideoProject> {
    let stage_s: String = row.get(2)?;
    let fmt_s: String = row.get(3)?;
    let vis_s: String = row.get(4)?;
    let prio_s: String = row.get(6)?;
    let plan_json: String = row.get(7)?;
    let data_json: String = row.get(8)?;
    let is_sample_i: i32 = row.get(9)?;

    let plan: PlanData = serde_json::from_str(&plan_json).unwrap_or_default();
    let data: VideoMetaData = serde_json::from_str(&data_json).unwrap_or_default();

    Ok(VideoProject {
        id: row.get(0)?,
        title: row.get(1)?,
        stage: Stage::parse(&stage_s).unwrap_or(Stage::Idea),
        format: VideoFormat::parse(&fmt_s).unwrap_or(VideoFormat::Long16x9),
        visibility: Visibility::parse(&vis_s).unwrap_or(Visibility::Private),
        target_date: row.get(5)?,
        priority: Priority::parse(&prio_s).unwrap_or(Priority::Normal),
        plan,
        data,
        is_sample: is_sample_i != 0,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

fn map_asset_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AssetRecord> {
    let kind_s: String = row.get(2)?;
    let size_i: i64 = row.get(5)?;
    let enc_i: i32 = row.get(8)?;
    Ok(AssetRecord {
        id: row.get(0)?,
        project_id: row.get(1)?,
        kind: AssetKind::parse(&kind_s).unwrap_or(AssetKind::Script),
        name: row.get(3)?,
        mime_type: row.get(4)?,
        size_bytes: size_i.max(0) as u64,
        sha256: row.get(6)?,
        external_url: row.get(7)?,
        encrypted: enc_i != 0,
        created_at: row.get(9)?,
    })
}
