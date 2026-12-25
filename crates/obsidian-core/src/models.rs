use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Idea,
    Script,
    Film,
    Edit,
    Publish,
}

impl Stage {
    pub fn as_str(self) -> &'static str {
        match self {
            Stage::Idea => "idea",
            Stage::Script => "script",
            Stage::Film => "film",
            Stage::Edit => "edit",
            Stage::Publish => "publish",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "idea" => Some(Stage::Idea),
            "script" => Some(Stage::Script),
            "film" => Some(Stage::Film),
            "edit" => Some(Stage::Edit),
            "publish" => Some(Stage::Publish),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum VideoFormat {
    #[serde(rename = "16:9")]
    Long16x9,
    #[serde(rename = "9:16")]
    Short9x16,
}

impl VideoFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            VideoFormat::Long16x9 => "16:9",
            VideoFormat::Short9x16 => "9:16",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "16:9" => Some(VideoFormat::Long16x9),
            "9:16" => Some(VideoFormat::Short9x16),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Private,
    Unlisted,
    Public,
}

impl Visibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Visibility::Private => "private",
            Visibility::Unlisted => "unlisted",
            Visibility::Public => "public",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "private" => Some(Visibility::Private),
            "unlisted" => Some(Visibility::Unlisted),
            "public" => Some(Visibility::Public),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    Low,
    Normal,
    High,
}

impl Priority {
    pub fn as_str(self) -> &'static str {
        match self {
            Priority::Low => "low",
            Priority::Normal => "normal",
            Priority::High => "high",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "low" => Some(Priority::Low),
            "normal" => Some(Priority::Normal),
            "high" => Some(Priority::High),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShotBlock {
    pub id: String,
    pub kind: String,
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanData {
    #[serde(default)]
    pub hook: String,
    #[serde(default)]
    pub script: String,
    #[serde(default)]
    pub shots: Vec<ShotBlock>,
    #[serde(default)]
    pub checklist: Vec<ChecklistItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChapterItem {
    pub id: String,
    pub time: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReferenceLink {
    pub id: String,
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoMetaData {
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub chapters: Vec<ChapterItem>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub references: Vec<ReferenceLink>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoProject {
    pub id: String,
    pub title: String,
    pub stage: Stage,
    pub format: VideoFormat,
    pub visibility: Visibility,
    #[serde(default)]
    pub target_date: Option<String>,
    pub priority: Priority,
    #[serde(default)]
    pub plan: PlanData,
    #[serde(default)]
    pub data: VideoMetaData,
    #[serde(default)]
    pub is_sample: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AssetKind {
    Thumb,
    Video,
    Audio,
    Script,
    Link,
}

impl AssetKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AssetKind::Thumb => "thumb",
            AssetKind::Video => "video",
            AssetKind::Audio => "audio",
            AssetKind::Script => "script",
            AssetKind::Link => "link",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "thumb" => Some(AssetKind::Thumb),
            "video" => Some(AssetKind::Video),
            "audio" => Some(AssetKind::Audio),
            "script" => Some(AssetKind::Script),
            "link" => Some(AssetKind::Link),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssetRecord {
    pub id: String,
    pub project_id: String,
    pub kind: AssetKind,
    pub name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub external_url: Option<String>,
    #[serde(default)]
    pub encrypted: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CategoryUsage {
    pub kind: AssetKind,
    pub bytes: u64,
    pub count: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectUsage {
    pub project_id: String,
    pub title: String,
    pub bytes: u64,
    pub count: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuotaStatus {
    Normal,
    Warn,
    Critical,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StorageStats {
    pub used_bytes: u64,
    pub quota_bytes: u64,
    pub percent: f64,
    pub status: QuotaStatus,
    pub asset_count: u64,
    pub orphan_blob_count: u64,
    pub orphan_bytes: u64,
    pub by_category: Vec<CategoryUsage>,
    pub by_project: Vec<ProjectUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultExportBundle {
    pub version: u32,
    pub exported_at: String,
    #[serde(default)]
    pub encrypted: bool,
    #[serde(default)]
    pub projects: Vec<VideoProject>,
    #[serde(default)]
    pub assets: Vec<AssetRecord>,
    #[serde(default)]
    pub blobs: HashMap<String, String>,
}
