use obsidian_core::sha256_hex;
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Clone)]
pub struct BlobStore {
    root: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct OrphanStats {
    pub count: u64,
    pub bytes: u64,
}

impl BlobStore {
    pub fn new(data_dir: &Path) -> Result<Self, String> {
        let root = data_dir.join("blobs");
        fs::create_dir_all(&root)
            .map_err(|e| format!("failed to create blob dir {}: {e}", root.display()))?;
        Ok(Self { root })
    }

    pub fn is_valid_hash(sha: &str) -> bool {
        sha.len() == 64
            && sha
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }

    fn path_for_hash(&self, sha: &str) -> Result<PathBuf, String> {
        if !Self::is_valid_hash(sha) {
            return Err("invalid sha256 blob key".into());
        }
        Ok(self.root.join(&sha[0..2]).join(&sha[2..4]).join(sha))
    }

    pub fn exists(&self, sha: &str) -> bool {
        self.path_for_hash(sha)
            .map(|p| p.is_file())
            .unwrap_or(false)
    }

    /// Writes bytes content-addressed by SHA-256 with atomic rename and deduplication.
    /// Returns `(sha256_hex, size_bytes, deduplicated)`.
    pub fn put_bytes(&self, bytes: &[u8]) -> Result<(String, u64, bool), String> {
        let sha = sha256_hex(bytes);
        let dest = self.path_for_hash(&sha)?;
        if dest.is_file() {
            return Ok((sha, bytes.len() as u64, true));
        }

        let parent = dest
            .parent()
            .ok_or_else(|| "missing parent dir".to_string())?;
        fs::create_dir_all(parent).map_err(|e| format!("mkdir blob bucket failed: {e}"))?;

        let tmp = parent.join(format!(".{}.tmp", Uuid::new_v4()));
        fs::write(&tmp, bytes).map_err(|e| format!("write temp blob failed: {e}"))?;
        if let Err(e) = fs::rename(&tmp, &dest) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("atomic blob rename failed: {e}"));
        }
        Ok((sha, bytes.len() as u64, false))
    }

    pub fn write_orphan_for_test(&self, bytes: &[u8]) -> Result<String, String> {
        let (sha, _, _) = self.put_bytes(bytes)?;
        Ok(sha)
    }

    pub fn read_all(&self, sha: &str) -> Result<Vec<u8>, String> {
        let path = self.path_for_hash(sha)?;
        fs::read(&path).map_err(|e| format!("failed reading blob: {e}"))
    }

    pub fn blob_size(&self, sha: &str) -> Result<u64, String> {
        let path = self.path_for_hash(sha)?;
        fs::metadata(&path)
            .map(|m| m.len())
            .map_err(|e| format!("blob metadata error: {e}"))
    }

    pub fn read_range(&self, sha: &str, range: ByteRange) -> Result<Vec<u8>, String> {
        let path = self.path_for_hash(sha)?;
        let mut file = fs::File::open(&path).map_err(|e| format!("open blob failed: {e}"))?;
        let total = file.metadata().map_err(|e| e.to_string())?.len();
        if total == 0 || range.start >= total || range.end < range.start {
            return Err("range not satisfiable".into());
        }
        let end = range.end.min(total - 1);
        let len = (end - range.start + 1) as usize;
        file.seek(SeekFrom::Start(range.start))
            .map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; len];
        file.read_exact(&mut buf).map_err(|e| e.to_string())?;
        Ok(buf)
    }

    pub fn scan_orphans(&self, referenced: &HashSet<String>) -> OrphanStats {
        let mut stats = OrphanStats::default();
        self.walk_blobs(|sha, path| {
            if !referenced.contains(sha) {
                stats.count += 1;
                stats.bytes += fs::metadata(path).map(|m| m.len()).unwrap_or(0);
            }
        });
        stats
    }

    pub fn cleanup_orphans(&self, referenced: &HashSet<String>) -> OrphanStats {
        let mut removed = OrphanStats::default();
        let mut to_remove = Vec::new();
        self.walk_blobs(|sha, path| {
            if !referenced.contains(sha) {
                let len = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                to_remove.push((path.to_path_buf(), len));
            }
        });
        for (path, len) in to_remove {
            if fs::remove_file(&path).is_ok() {
                removed.count += 1;
                removed.bytes += len;
            }
        }
        removed
    }

    fn walk_blobs<F>(&self, mut cb: F)
    where
        F: FnMut(&str, &Path),
    {
        let Ok(l1_entries) = fs::read_dir(&self.root) else {
            return;
        };
        for l1 in l1_entries.flatten() {
            let l1_path = l1.path();
            if !l1_path.is_dir() {
                continue;
            }
            let Ok(l2_entries) = fs::read_dir(&l1_path) else {
                continue;
            };
            for l2 in l2_entries.flatten() {
                let l2_path = l2.path();
                if !l2_path.is_dir() {
                    continue;
                }
                let Ok(files) = fs::read_dir(&l2_path) else {
                    continue;
                };
                for file in files.flatten() {
                    let fpath = file.path();
                    if !fpath.is_file() {
                        continue;
                    }
                    if let Some(name) = fpath.file_name().and_then(|n| n.to_str()) {
                        if Self::is_valid_hash(name) {
                            cb(name, &fpath);
                        }
                    }
                }
            }
        }
    }
}

pub fn parse_byte_range(header: &str, total: u64) -> Option<ByteRange> {
    if total == 0 {
        return None;
    }
    let spec = header.trim().strip_prefix("bytes=")?;
    // Support single byte range only
    if spec.contains(',') {
        return None;
    }
    let (start_s, end_s) = spec.split_once('-')?;
    let start_s = start_s.trim();
    let end_s = end_s.trim();

    if start_s.is_empty() {
        // Suffix range: bytes=-500
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        Some(ByteRange {
            start,
            end: total - 1,
        })
    } else if end_s.is_empty() {
        // Open-ended range: bytes=100-
        let start: u64 = start_s.parse().ok()?;
        if start >= total {
            return None;
        }
        Some(ByteRange {
            start,
            end: total - 1,
        })
    } else {
        let start: u64 = start_s.parse().ok()?;
        let end: u64 = end_s.parse().ok()?;
        if start >= total || end < start {
            return None;
        }
        Some(ByteRange {
            start,
            end: end.min(total - 1),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn byte_range_parsing() {
        assert_eq!(
            parse_byte_range("bytes=0-9", 100),
            Some(ByteRange { start: 0, end: 9 })
        );
        assert_eq!(
            parse_byte_range("bytes=90-", 100),
            Some(ByteRange { start: 90, end: 99 })
        );
        assert_eq!(
            parse_byte_range("bytes=-10", 100),
            Some(ByteRange { start: 90, end: 99 })
        );
        assert_eq!(parse_byte_range("bytes=100-120", 100), None);
        assert_eq!(parse_byte_range("bytes=10-5", 100), None);
    }

    #[test]
    fn rejects_path_traversal_hash() {
        assert!(!BlobStore::is_valid_hash("../../etc/passwd"));
        assert!(!BlobStore::is_valid_hash(&"A".repeat(64)));
        assert!(BlobStore::is_valid_hash(&"a".repeat(64)));
    }
}
