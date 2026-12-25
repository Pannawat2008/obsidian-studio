use crate::models::{
    AssetKind, AssetRecord, CategoryUsage, ProjectUsage, QuotaStatus, StorageStats, VideoProject,
};
use std::collections::HashMap;

pub fn compute_storage_stats(
    projects: &[VideoProject],
    assets: &[AssetRecord],
    quota_bytes: u64,
    orphan_blob_count: u64,
    orphan_bytes: u64,
) -> StorageStats {
    let mut used_bytes: u64 = 0;
    let mut cat_bytes: HashMap<AssetKind, (u64, u64)> = HashMap::new();
    let mut proj_bytes: HashMap<&str, (u64, u64)> = HashMap::new();

    for kind in [
        AssetKind::Thumb,
        AssetKind::Video,
        AssetKind::Audio,
        AssetKind::Script,
        AssetKind::Link,
    ] {
        cat_bytes.insert(kind, (0, 0));
    }

    for asset in assets {
        let counted_bytes = if asset.kind == AssetKind::Link {
            0
        } else {
            asset.size_bytes
        };
        used_bytes = used_bytes.saturating_add(counted_bytes);
        let c_entry = cat_bytes.entry(asset.kind).or_insert((0, 0));
        c_entry.0 = c_entry.0.saturating_add(counted_bytes);
        c_entry.1 = c_entry.1.saturating_add(1);

        let p_entry = proj_bytes
            .entry(asset.project_id.as_str())
            .or_insert((0, 0));
        p_entry.0 = p_entry.0.saturating_add(counted_bytes);
        p_entry.1 = p_entry.1.saturating_add(1);
    }

    let percent = if quota_bytes == 0 {
        0.0
    } else {
        ((used_bytes as f64 / quota_bytes as f64) * 100.0).min(100.0)
    };

    let status = if percent >= 95.0 {
        QuotaStatus::Critical
    } else if percent >= 80.0 {
        QuotaStatus::Warn
    } else {
        QuotaStatus::Normal
    };

    let by_category = [
        AssetKind::Thumb,
        AssetKind::Video,
        AssetKind::Audio,
        AssetKind::Script,
        AssetKind::Link,
    ]
    .into_iter()
    .map(|kind| {
        let (bytes, count) = cat_bytes.get(&kind).copied().unwrap_or((0, 0));
        let pct = if used_bytes == 0 {
            0.0
        } else {
            (bytes as f64 / used_bytes as f64) * 100.0
        };
        CategoryUsage {
            kind,
            bytes,
            count,
            percent: (pct * 10.0).round() / 10.0,
        }
    })
    .collect();

    let mut by_project: Vec<ProjectUsage> = projects
        .iter()
        .map(|p| {
            let (bytes, count) = proj_bytes.get(p.id.as_str()).copied().unwrap_or((0, 0));
            let pct = if used_bytes == 0 {
                0.0
            } else {
                (bytes as f64 / used_bytes as f64) * 100.0
            };
            ProjectUsage {
                project_id: p.id.clone(),
                title: p.title.clone(),
                bytes,
                count,
                percent: (pct * 10.0).round() / 10.0,
            }
        })
        .collect();
    by_project.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.title.cmp(&b.title)));

    StorageStats {
        used_bytes,
        quota_bytes,
        percent: (percent * 10.0).round() / 10.0,
        status,
        asset_count: assets.len() as u64,
        orphan_blob_count,
        orphan_bytes,
        by_category,
        by_project,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{PlanData, Priority, Stage, VideoFormat, VideoMetaData, Visibility};

    fn make_project(id: &str, title: &str) -> VideoProject {
        VideoProject {
            id: id.into(),
            title: title.into(),
            stage: Stage::Edit,
            format: VideoFormat::Long16x9,
            visibility: Visibility::Private,
            target_date: None,
            priority: Priority::Normal,
            plan: PlanData::default(),
            data: VideoMetaData::default(),
            is_sample: false,
            created_at: "2026-12-25T00:00:00Z".into(),
            updated_at: "2026-12-25T00:00:00Z".into(),
        }
    }

    fn make_asset(id: &str, project_id: &str, kind: AssetKind, size_bytes: u64) -> AssetRecord {
        AssetRecord {
            id: id.into(),
            project_id: project_id.into(),
            kind,
            name: id.into(),
            mime_type: "application/octet-stream".into(),
            size_bytes,
            sha256: None,
            external_url: None,
            encrypted: false,
            created_at: "2026-12-25T00:00:00Z".into(),
        }
    }

    #[test]
    fn quota_thresholds_and_external_links() {
        let projects = vec![make_project("p1", "Alpha"), make_project("p2", "Beta")];
        let assets = vec![
            make_asset("a1", "p1", AssetKind::Video, 800),
            make_asset("a2", "p2", AssetKind::Thumb, 50),
            make_asset("a3", "p1", AssetKind::Link, 9999), // links excluded from bytes
        ];
        let stats = compute_storage_stats(&projects, &assets, 1000, 1, 128);
        assert_eq!(stats.used_bytes, 850);
        assert_eq!(stats.status, QuotaStatus::Warn);
        assert_eq!(stats.asset_count, 3);
        assert_eq!(stats.by_project[0].project_id, "p1");
        assert_eq!(stats.orphan_blob_count, 1);

        let crit = compute_storage_stats(&projects, &assets, 860, 0, 0);
        assert_eq!(crit.status, QuotaStatus::Critical);

        let normal = compute_storage_stats(&projects, &assets, 5000, 0, 0);
        assert_eq!(normal.status, QuotaStatus::Normal);
    }
}
