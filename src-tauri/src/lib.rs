// Monastic Economies desktop app: the website (a Nuxt single-page app, built with
// `nuxt generate`) in a window, plus the data it reads.
//
// The data build runs in the webview (shared/build-data, called from app/desktop/desktop.ts).
// This side reads the chosen data folder for it, saves the result in the app's data folder
//
//   <app data>/data/        JSON written by the build (catalog.json, charters/…)
//   <app data>/images/      facsimile images copied from the imported folder
//   <app data>/iiif-cache/  fetched IIIF manifests, for imports without internet
//   <app data>/import.json  what was imported last (folder, time, counts, report)
//
// and serves data/ and images/ to the page under the "site" protocol
// (site://localhost/… on macOS and Linux, http://site.localhost/… on Windows).

use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use percent_encoding::percent_decode_str;
use serde::Serialize;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{ipc, AppHandle, Manager, Runtime};

fn app_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// a relative path that stays inside its folder: no "..", no root, no drive
fn safe_rel(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if !path.is_empty() && p.components().all(|c| matches!(c, Component::Normal(_))) {
        Ok(p)
    } else {
        Err(format!("invalid path: {path}"))
    }
}

// ---- reading the data folder (paths come from the folder dialog) --------------------

#[derive(Serialize)]
struct Entry {
    name: String,
    dir: bool,
}

#[tauri::command]
fn read_file(path: String) -> Result<ipc::Response, String> {
    fs::read(&path)
        .map(ipc::Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// a folder's entries; empty when it does not exist
#[tauri::command]
fn list_dir(path: String) -> Vec<Entry> {
    let Ok(entries) = fs::read_dir(&path) else {
        return vec![];
    };
    entries
        .flatten()
        .map(|e| Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            // follows links, like the Node build
            dir: e.path().is_dir(),
        })
        .collect()
}

// ---- IIIF manifest cache -----------------------------------------------------------

#[tauri::command]
fn cache_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let file = app_dir(&app)?.join("iiif-cache").join(safe_rel(&key)?);
    Ok(fs::read_to_string(file).ok())
}

#[tauri::command]
fn cache_set(app: AppHandle, key: String, text: String) -> Result<(), String> {
    let dir = app_dir(&app)?.join("iiif-cache");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(safe_rel(&key)?), text).map_err(|e| e.to_string())
}

// ---- the imported data -------------------------------------------------------------

/// what was imported last (import.json), or null before the first import
#[tauri::command]
fn data_info(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    let file = app_dir(&app)?.join("import.json");
    let Ok(text) = fs::read_to_string(file) else {
        return Ok(None);
    };
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// the copy is up to date: same size and not older than the source
fn fresh(src: &Path, dest: &Path) -> bool {
    let (Ok(a), Ok(b)) = (fs::metadata(src), fs::metadata(dest)) else {
        return false;
    };
    match (a.modified(), b.modified()) {
        (Ok(ma), Ok(mb)) => a.len() == b.len() && ma <= mb,
        _ => false,
    }
}

/// removes every file below `dir` that is not in `keep`, and folders left empty
fn prune(dir: &Path, keep: &HashSet<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let path = e.path();
        if path.is_dir() {
            prune(&path, keep);
            let _ = fs::remove_dir(&path); // only succeeds when empty
        } else if !keep.contains(&path) {
            let _ = fs::remove_file(&path);
        }
    }
}

fn save(root: &Path, files: Vec<(String, String)>, images: Vec<(String, String)>, info: String) -> Result<(), String> {
    let err = |e: std::io::Error| e.to_string();
    let data = root.join("data");
    let next = root.join("data.new");
    let old = root.join("data.old");

    // 1. the new JSON next to the current one
    let _ = fs::remove_dir_all(&next);
    for (name, content) in files {
        let file = next.join(safe_rel(&name)?);
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(err)?;
        }
        fs::write(file, content).map_err(err)?;
    }

    // 2. images: copy only what changed (they can be large)
    let image_dir = root.join("images");
    let mut keep = HashSet::new();
    for (dest, src) in images {
        // rebuilt from its components, so it matches the paths prune() reads (\ on Windows)
        let target: PathBuf = image_dir.join(safe_rel(&dest)?).components().collect();
        let src = PathBuf::from(src);
        if !fresh(&src, &target) {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(err)?;
            }
            fs::copy(&src, &target).map_err(|e| format!("{}: {e}", src.display()))?;
        }
        keep.insert(target);
    }

    // 3. switch over, then drop what is no longer used
    let _ = fs::remove_dir_all(&old);
    if data.exists() {
        fs::rename(&data, &old).map_err(err)?;
    }
    fs::rename(&next, &data).map_err(err)?;
    let _ = fs::remove_dir_all(&old);
    prune(&image_dir, &keep);
    fs::write(root.join("import.json"), info).map_err(err)
}

/// replaces the imported data: `files` are (path below data/, JSON), `images` are
/// (path below images/, absolute source file)
#[tauri::command]
async fn save_import(
    app: AppHandle,
    files: Vec<(String, String)>,
    images: Vec<(String, String)>,
    info: String,
) -> Result<(), String> {
    let root = app_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || save(&root, files, images, info))
        .await
        .map_err(|e| e.to_string())?
}

// ---- "site" protocol: serves data/ and images/ ---------------------------------------

fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("json") => "application/json",
        Some("geojson") => "application/geo+json",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("tif" | "tiff") => "image/tiff",
        Some("svg") => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn serve<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let status = |code: StatusCode| {
        Response::builder()
            .status(code)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Vec::new())
            .unwrap()
    };
    let path = percent_decode_str(request.uri().path()).decode_utf8_lossy();
    let path = path.trim_start_matches('/');
    let Ok(rel) = safe_rel(path) else {
        return status(StatusCode::BAD_REQUEST);
    };
    if !(path.starts_with("data/") || path.starts_with("images/")) {
        return status(StatusCode::NOT_FOUND);
    }
    let Ok(root) = app_dir(app) else {
        return status(StatusCode::INTERNAL_SERVER_ERROR);
    };
    let file = root.join(rel);
    match fs::read(&file) {
        Ok(body) => Response::builder()
            .header(header::CONTENT_TYPE, content_type(&file))
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::CACHE_CONTROL, "no-cache")
            .body(body)
            .unwrap(),
        Err(_) => status(StatusCode::NOT_FOUND),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("site", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(serve(&app, &request)));
        })
        .invoke_handler(tauri::generate_handler![
            read_file,
            path_exists,
            list_dir,
            cache_get,
            cache_set,
            data_info,
            save_import
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
