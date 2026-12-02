//! 纯 Rust 标准 ZIP 全量备份导出（零第三方 crate 依赖）。
//!
//! 使用标准 ZIP STORE（压缩方法 0）+ IEEE 802.3 CRC-32 + UTF-8 文件名标志位（bit 11），
//! Windows 资源管理器、macOS 访达与 Android 文件管理器均可原生直接解压。
//! 打包内容：backup-manifest.json、metadata.json、notes/**、images/**、attachments/**、audio/**、backgrounds/**。

use crate::services::notes::AppError;
use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportResult {
    pub path: String,
    pub file_count: usize,
    pub total_bytes: u64,
    pub archive_bytes: u64,
}

const BACKUP_SUBDIRS: &[&str] = &["notes", "images", "attachments", "audio", "backgrounds"];

fn io_err(context: &str, err: io::Error) -> AppError {
    AppError {
        code: "io".into(),
        message: format!("{context}: {err}"),
        details: Default::default(),
    }
}

/// 标准 IEEE 802.3 CRC-32（与 ZIP 规范一致）。
fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

/// 当前本地时间的 MS-DOS 压缩时间与日期（ZIP header 标准格式）。
fn current_dos_datetime() -> (u16, u16) {
    use chrono::{Datelike, Timelike};
    let now = chrono::Local::now();
    let year = now.year().clamp(1980, 2107) as u16;
    let month = now.month() as u16;
    let day = now.day() as u16;
    let hour = now.hour() as u16;
    let minute = now.minute() as u16;
    let second = (now.second() / 2) as u16;
    let dos_time = (hour << 11) | (minute << 5) | second;
    let dos_date = ((year - 1980) << 9) | (month << 5) | day;
    (dos_time, dos_date)
}

struct CentralDirEntry {
    name_bytes: Vec<u8>,
    crc: u32,
    size: u32,
    local_header_offset: u32,
    dos_time: u16,
    dos_date: u16,
}

struct SimpleZipWriter<W: Write> {
    writer: W,
    offset: u64,
    entries: Vec<CentralDirEntry>,
    dos_time: u16,
    dos_date: u16,
}

impl<W: Write> SimpleZipWriter<W> {
    fn new(writer: W) -> Self {
        let (dos_time, dos_date) = current_dos_datetime();
        Self {
            writer,
            offset: 0,
            entries: Vec::new(),
            dos_time,
            dos_date,
        }
    }

    fn write_all_counted(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.writer.write_all(bytes)?;
        self.offset += bytes.len() as u64;
        Ok(())
    }

    fn add_file(&mut self, archive_name: &str, data: &[u8]) -> io::Result<()> {
        let name_bytes = archive_name.as_bytes().to_vec();
        if name_bytes.len() > u16::MAX as usize {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "archive entry path exceeds 65535 bytes",
            ));
        }
        if data.len() > u32::MAX as usize || self.offset > u32::MAX as u64 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "backup archive exceeds 4 GiB standard ZIP limit",
            ));
        }

        let crc = crc32(data);
        let size = data.len() as u32;
        let local_header_offset = self.offset as u32;
        let flags: u16 = 0x0800; // UTF-8 filename encoding

        let mut header = [0u8; 30];
        header[0..4].copy_from_slice(&0x0403_4B50u32.to_le_bytes()); // Local file header signature
        header[4..6].copy_from_slice(&20u16.to_le_bytes()); // Version needed: 2.0
        header[6..8].copy_from_slice(&flags.to_le_bytes());
        header[8..10].copy_from_slice(&0u16.to_le_bytes()); // Compression method: 0 (STORE)
        header[10..12].copy_from_slice(&self.dos_time.to_le_bytes());
        header[12..14].copy_from_slice(&self.dos_date.to_le_bytes());
        header[14..18].copy_from_slice(&crc.to_le_bytes());
        header[18..22].copy_from_slice(&size.to_le_bytes()); // Compressed size
        header[22..26].copy_from_slice(&size.to_le_bytes()); // Uncompressed size
        header[26..28].copy_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        header[28..30].copy_from_slice(&0u16.to_le_bytes()); // Extra field length

        self.write_all_counted(&header)?;
        self.write_all_counted(&name_bytes)?;
        self.write_all_counted(data)?;

        self.entries.push(CentralDirEntry {
            name_bytes,
            crc,
            size,
            local_header_offset,
            dos_time: self.dos_time,
            dos_date: self.dos_date,
        });
        Ok(())
    }

    fn finish(mut self) -> io::Result<u64> {
        let central_dir_offset = self.offset;
        let flags: u16 = 0x0800;

        for entry in std::mem::take(&mut self.entries) {
            let mut cd = [0u8; 46];
            cd[0..4].copy_from_slice(&0x0201_4B50u32.to_le_bytes()); // Central dir header signature
            cd[4..6].copy_from_slice(&20u16.to_le_bytes()); // Version made by
            cd[6..8].copy_from_slice(&20u16.to_le_bytes()); // Version needed
            cd[8..10].copy_from_slice(&flags.to_le_bytes());
            cd[10..12].copy_from_slice(&0u16.to_le_bytes()); // STORE
            cd[12..14].copy_from_slice(&entry.dos_time.to_le_bytes());
            cd[14..16].copy_from_slice(&entry.dos_date.to_le_bytes());
            cd[16..20].copy_from_slice(&entry.crc.to_le_bytes());
            cd[20..24].copy_from_slice(&entry.size.to_le_bytes());
            cd[24..28].copy_from_slice(&entry.size.to_le_bytes());
            cd[28..30].copy_from_slice(&(entry.name_bytes.len() as u16).to_le_bytes());
            cd[30..32].copy_from_slice(&0u16.to_le_bytes()); // Extra len
            cd[32..34].copy_from_slice(&0u16.to_le_bytes()); // Comment len
            cd[34..36].copy_from_slice(&0u16.to_le_bytes()); // Disk number
            cd[36..38].copy_from_slice(&0u16.to_le_bytes()); // Internal attrs
            cd[38..42].copy_from_slice(&0u32.to_le_bytes()); // External attrs
            cd[42..46].copy_from_slice(&entry.local_header_offset.to_le_bytes());

            self.write_all_counted(&cd)?;
            self.write_all_counted(&entry.name_bytes)?;
            self.entries.push(entry);
        }

        let central_dir_size = self.offset - central_dir_offset;
        let entry_count = self.entries.len().min(u16::MAX as usize) as u16;

        let mut eocd = [0u8; 22];
        eocd[0..4].copy_from_slice(&0x0605_4B50u32.to_le_bytes()); // EOCD signature
        eocd[4..6].copy_from_slice(&0u16.to_le_bytes()); // Disk number
        eocd[6..8].copy_from_slice(&0u16.to_le_bytes()); // Start disk
        eocd[8..10].copy_from_slice(&entry_count.to_le_bytes());
        eocd[10..12].copy_from_slice(&entry_count.to_le_bytes());
        eocd[12..16].copy_from_slice(&(central_dir_size as u32).to_le_bytes());
        eocd[16..20].copy_from_slice(&(central_dir_offset as u32).to_le_bytes());
        eocd[20..22].copy_from_slice(&0u16.to_le_bytes()); // Comment len

        self.write_all_counted(&eocd)?;
        self.writer.flush()?;
        Ok(self.offset)
    }
}

fn collect_files_recursive(
    base_dir: &Path,
    current_dir: &Path,
    out: &mut Vec<(String, PathBuf)>,
) -> io::Result<()> {
    if !current_dir.is_dir() {
        return Ok(());
    }
    let mut entries: Vec<_> = fs::read_dir(current_dir)?.filter_map(Result::ok).collect();
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let path = entry.path();
        let file_name = entry.file_name();
        let name_str = file_name.to_string_lossy();
        if name_str.starts_with('.') || name_str.ends_with(".tmp") {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.is_dir() {
            collect_files_recursive(base_dir, &path, out)?;
        } else if meta.is_file() {
            if let Ok(rel) = path.strip_prefix(base_dir) {
                let archive_name = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("/");
                out.push((archive_name, path));
            }
        }
    }
    Ok(())
}

/// 将整个笔记数据目录打包为标准 `.zip` 备份文件（原子写入：先写 `.tmp` 再重命名）。
pub fn export_backup_zip(
    data_dir: &Path,
    target_path: &Path,
) -> Result<BackupExportResult, AppError> {
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent).map_err(|e| io_err("创建备份目标目录失败", e))?;
    }

    let mut files: Vec<(String, PathBuf)> = Vec::new();
    let metadata_path = data_dir.join("metadata.json");
    if metadata_path.is_file() {
        files.push(("metadata.json".to_string(), metadata_path));
    }
    for sub in BACKUP_SUBDIRS {
        let sub_path = data_dir.join(sub);
        if sub_path.is_dir() {
            collect_files_recursive(data_dir, &sub_path, &mut files)
                .map_err(|e| io_err(&format!("扫描 {sub} 目录失败"), e))?;
        }
    }

    let tmp_path = target_path.with_file_name(format!(
        ".{}.{}.zip.tmp",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));

    let write_res = (|| -> Result<(usize, u64, u64), AppError> {
        let file = File::create(&tmp_path).map_err(|e| io_err("创建临时备份文件失败", e))?;
        let mut zip = SimpleZipWriter::new(BufWriter::new(file));

        let mut total_bytes: u64 = 0;
        let mut written_count: usize = 0;

        for (archive_name, disk_path) in &files {
            let bytes = fs::read(disk_path)
                .map_err(|e| io_err(&format!("读取文件 {archive_name} 失败"), e))?;
            total_bytes += bytes.len() as u64;
            zip.add_file(archive_name, &bytes)
                .map_err(|e| io_err(&format!("写入备份条目 {archive_name} 失败"), e))?;
            written_count += 1;
        }

        let manifest = serde_json::json!({
            "app": "素记 (Suji)",
            "appVersion": env!("CARGO_PKG_VERSION"),
            "platform": std::env::consts::OS,
            "exportedAt": chrono::Local::now().to_rfc3339(),
            "fileCount": written_count,
            "totalBytes": total_bytes,
        });
        let manifest_bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
        zip.add_file("backup-manifest.json", &manifest_bytes)
            .map_err(|e| io_err("写入备份清单失败", e))?;

        let archive_bytes = zip.finish().map_err(|e| io_err("封装 ZIP 备份失败", e))?;
        Ok((written_count, total_bytes, archive_bytes))
    })();

    let (written_count, total_bytes, archive_bytes) = match write_res {
        Ok(val) => val,
        Err(err) => {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }
    };

    if target_path.exists() {
        let _ = fs::remove_file(target_path);
    }
    fs::rename(&tmp_path, target_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        io_err("保存备份文件失败", e)
    })?;

    Ok(BackupExportResult {
        path: target_path.to_string_lossy().to_string(),
        file_count: written_count,
        total_bytes,
        archive_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_matches_standard_test_vector() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn export_backup_zip_creates_valid_archive_with_utf8_names() {
        let tmp = std::env::temp_dir().join(format!("floral_backup_test_{}", uuid::Uuid::new_v4()));
        let notes_dir = tmp.join("notes");
        let images_dir = tmp.join("images").join("_shared");
        fs::create_dir_all(&notes_dir).unwrap();
        fs::create_dir_all(&images_dir).unwrap();
        fs::write(tmp.join("metadata.json"), br#"{"notes":[]}"#).unwrap();
        fs::write(notes_dir.join("测试笔记.md"), "你好花笺".as_bytes()).unwrap();
        fs::write(images_dir.join("pic.png"), &[0x89, 0x50, 0x4E, 0x47]).unwrap();

        let out_zip = tmp.join("out").join("花笺备份.zip");
        let res = export_backup_zip(&tmp, &out_zip).unwrap();
        assert_eq!(res.file_count, 3);
        assert!(res.archive_bytes > 100);

        let bytes = fs::read(&out_zip).unwrap();
        // Local file header magic
        assert_eq!(&bytes[0..4], b"PK\x03\x04");
        // End of central directory magic at tail (comment len = 0 -> last 22 bytes)
        assert_eq!(&bytes[bytes.len() - 22..bytes.len() - 18], b"PK\x05\x06");
        // UTF-8 Chinese filename is stored intact inside archive
        assert!(bytes
            .windows("notes/测试笔记.md".len())
            .any(|w| w == "notes/测试笔记.md".as_bytes()));

        let _ = fs::remove_dir_all(&tmp);
    }
}
