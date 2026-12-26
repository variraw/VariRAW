use crate::catalog::index::{self, roots, scanner, watcher};
use crate::catalog::keywords::{text, unavailable};
use chrono::{DateTime, Local};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, PoisonError};

static RELOAD: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryRoot {
    id: String,
    name: String,
    path: String,
    state: &'static str,
    photo_count: u64,
    scanning: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineFolder {
    name: String,
    path: String,
    date: String,
    image_count: u64,
}

struct TimelineDir {
    root_id: String,
    rel_path: String,
    image_count: u64,
    captured: Option<String>,
    modified: Option<i64>,
    has_subdirs: bool,
}

pub fn start() {
    reload_roots(false);
    std::thread::spawn(reload);
}

pub fn reload() {
    reload_roots(true);
}

fn reload_roots(probe_network: bool) {
    let _reload = RELOAD.lock().unwrap_or_else(PoisonError::into_inner);
    let before = roots::library_roots();
    let library = roots::reload(probe_network);
    watcher::update_roots(&library);
    let arrived: Vec<_> = library
        .iter()
        .filter(|root| {
            !before
                .iter()
                .any(|old| old.id == root.id && old.mount == root.mount && old.is_online())
        })
        .cloned()
        .collect();
    let changed: Vec<_> = library
        .iter()
        .filter(|root| {
            !before
                .iter()
                .any(|old| old.id == root.id && old.mount == root.mount && old.state == root.state)
        })
        .cloned()
        .collect();
    scanner::schedule_roots(&arrived);
    watcher::announce_listed(&changed);
    crate::catalog::changed("roots");
    crate::catalog::changed("counts");
}

fn photo_counts() -> HashMap<String, u64> {
    index::get()
        .and_then(|index| {
            index::barrier();
            index
                .read(|conn| {
                    conn.prepare(
                        "SELECT root_id, coalesce(sum(photo_count), 0) FROM dirs GROUP BY root_id",
                    )?
                    .query_map([], |row| Ok((row.get(0)?, row.get::<_, i64>(1)? as u64)))?
                    .collect()
                })
                .ok()
        })
        .unwrap_or_default()
}

fn list() -> Vec<LibraryRoot> {
    let counts = photo_counts();
    let scanning = scanner::scanning_roots();
    roots::library_roots()
        .iter()
        .map(|root| LibraryRoot {
            id: root.id.clone(),
            name: root.name.clone(),
            path: root.mount.to_string_lossy().into_owned(),
            state: root.state.as_str(),
            photo_count: counts.get(&root.id).copied().unwrap_or(0),
            scanning: scanning.contains(&root.id),
        })
        .collect()
}

#[tauri::command]
pub async fn library_roots() -> Result<Vec<LibraryRoot>, String> {
    tauri::async_runtime::spawn_blocking(list)
        .await
        .map_err(|e| e.to_string())
}

fn timeline_date(time: DateTime<Local>) -> String {
    time.format("%Y-%m-%d %H:%M:%S").to_string()
}

fn created_date(path: &Path) -> Option<String> {
    let metadata = path.metadata().ok()?;
    let created = metadata.created().or_else(|_| metadata.modified()).ok()?;
    Some(timeline_date(created.into()))
}

fn timeline() -> Result<Vec<TimelineFolder>, String> {
    let index = index::get().ok_or_else(unavailable)?;
    index::barrier();
    let dirs: Vec<TimelineDir> = index
        .read(|conn| {
            conn.prepare(
                "SELECT d.root_id, d.rel_path, d.photo_count, min(i.capture_time), min(f.mtime),
                   EXISTS(SELECT 1 FROM dirs c WHERE c.parent_id = d.dir_id)
                 FROM dirs d JOIN roots r ON r.root_id = d.root_id
                 LEFT JOIN files f ON f.dir_id = d.dir_id AND f.kind IN ('photo', 'video')
                 LEFT JOIN images i ON i.file_id = f.file_id
                 WHERE r.kind = 'library' GROUP BY d.dir_id",
            )?
            .query_map([], |row| {
                Ok(TimelineDir {
                    root_id: row.get(0)?,
                    rel_path: row.get(1)?,
                    image_count: row.get::<_, i64>(2)? as u64,
                    captured: row.get(3)?,
                    modified: row.get(4)?,
                    has_subdirs: row.get(5)?,
                })
            })?
            .collect()
        })
        .map_err(text)?;
    let roots: HashMap<String, _> = roots::library_roots()
        .into_iter()
        .map(|root| (root.id.clone(), root))
        .collect();
    let mut folder_dates = index::current_settings().folder_dates;
    let mut folders: Vec<TimelineFolder> = dirs
        .into_iter()
        .filter_map(|dir| {
            let root = roots.get(&dir.root_id)?;
            let path = roots::dir_path(&root.mount, &dir.rel_path);
            if roots::locate_dir(&path)?.0.id != root.id {
                return None;
            }
            let path_text = path.to_string_lossy().into_owned();
            let own_date = folder_dates.remove(&path_text);
            let date = match (own_date.or(dir.captured), dir.modified) {
                (Some(date), _) => date,
                (None, Some(modified)) => {
                    timeline_date(DateTime::from_timestamp_nanos(modified).into())
                }
                (None, None) if dir.has_subdirs || !root.is_online() => return None,
                (None, None) => created_date(&path)?,
            };
            Some(TimelineFolder {
                name: roots::folder_name(&path),
                path: path_text,
                date,
                image_count: dir.image_count,
            })
        })
        .collect();
    folders.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| a.path.cmp(&b.path)));
    Ok(folders)
}

#[tauri::command]
pub async fn library_timeline() -> Result<Vec<TimelineFolder>, String> {
    tauri::async_runtime::spawn_blocking(timeline)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn library_rescan(path: String) {
    scanner::schedule_tree(Path::new(&path));
}
