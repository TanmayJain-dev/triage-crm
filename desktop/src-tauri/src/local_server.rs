use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use percent_encoding::percent_decode_str;
use reqwest::blocking::Client;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::Method;
use serde_json::{json, Value};
use tiny_http::{Header, Response, Server, StatusCode};

pub const LOOPBACK_ADDR: &str = "127.0.0.1:43120";
const UPSTREAM_BASE: &str = "https://triage-crm.tanmayjain.workers.dev";

fn triage_root() -> PathBuf {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    std::env::var_os("TRIAGE_LOCAL_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("Triage"))
}

fn cache_dir() -> PathBuf {
    triage_root().join(".triage-cache")
}

fn json_response(status: u16, value: &Value) -> Response<Cursor<Vec<u8>>> {
    let bytes = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    let mut res = Response::from_data(bytes).with_status_code(StatusCode(status));
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"application/json; charset=utf-8"[..])
    {
        res.add_header(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
        res.add_header(h);
    }
    res
}

fn text_response(status: u16, body: &str) -> Response<Cursor<Vec<u8>>> {
    Response::from_data(body.as_bytes().to_vec()).with_status_code(StatusCode(status))
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") | Some("webmanifest") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("wasm") => "application/wasm",
        Some("pdf") => "application/pdf",
        Some("md") => "text/markdown; charset=utf-8",
        Some("txt") | Some("log") => "text/plain; charset=utf-8",
        Some("csv") => "text/csv; charset=utf-8",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mp3") => "audio/mpeg",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        Some("zip") => "application/zip",
        _ => "application/octet-stream",
    }
}

fn is_allowed_host_and_origin(req: &tiny_http::Request) -> bool {
    let mut host_ok = true;
    for h in req.headers() {
        let name = h.field.as_str().as_str();
        if name.eq_ignore_ascii_case("host") {
            let v = h.value.as_str().to_ascii_lowercase();
            host_ok = v == "127.0.0.1:43120"
                || v == "localhost:43120"
                || v == "127.0.0.1"
                || v == "localhost";
        } else if name.eq_ignore_ascii_case("origin") {
            let v = h.value.as_str().to_ascii_lowercase();
            if v != "http://127.0.0.1:43120"
                && v != "http://localhost:43120"
                && v != "null"
                && v != "tauri://localhost"
            {
                return false;
            }
        }
    }
    host_ok
}

fn split_path_query(raw_url: &str) -> (&str, &str) {
    match raw_url.split_once('?') {
        Some((p, q)) => (p, q),
        None => (raw_url, ""),
    }
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let dk = percent_decode_str(&k.replace('+', " "))
            .decode_utf8_lossy()
            .into_owned();
        let dv = percent_decode_str(&v.replace('+', " "))
            .decode_utf8_lossy()
            .into_owned();
        map.insert(dk, dv);
    }
    map
}

fn resolve_manifest_file(file_id: &str) -> Option<(PathBuf, String)> {
    let manifest_bytes = fs::read(cache_dir().join("sync-manifest.json")).ok()?;
    let manifest: Value = serde_json::from_slice(&manifest_bytes).ok()?;
    let entry = manifest.get("files")?.get(file_id)?;
    let rel = entry.get("localRelPath")?.as_str()?;
    let mime = entry
        .get("mimeType")
        .and_then(|v| v.as_str())
        .unwrap_or("application/octet-stream")
        .to_string();

    let root = fs::canonicalize(triage_root()).ok()?;
    let mut target = root.clone();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(seg) => target.push(seg),
            _ => return None,
        }
    }
    let canon = fs::canonicalize(target).ok()?;
    if !canon.starts_with(&root) || !canon.is_file() {
        return None;
    }
    Some((canon, mime))
}

fn parse_byte_range(header_val: &str, total: u64) -> Option<(u64, u64)> {
    let s = header_val.trim();
    if !s.to_ascii_lowercase().starts_with("bytes=") || total == 0 {
        return None;
    }
    let spec = &s[6..];
    if spec.contains(',') {
        return None;
    }
    let (start_s, end_s) = spec.split_once('-')?;
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let len = suffix.min(total);
        return Some((total - len, total - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn serve_file_with_range(
    req: &tiny_http::Request,
    path: &Path,
    mime: &str,
    cache_control: &str,
) -> Response<Cursor<Vec<u8>>> {
    let mut file = match File::open(path) {
        Ok(f) => f,
        Err(_) => return text_response(404, "Not found"),
    };
    let total = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => return text_response(500, "Stat failed"),
    };
    let is_head = req.method().as_str().eq_ignore_ascii_case("HEAD");
    let range_hdr = req
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case("range"))
        .map(|h| h.value.as_str().to_string());

    if let Some(rh) = range_hdr {
        if let Some((start, end)) = parse_byte_range(&rh, total) {
            let chunk_len = end - start + 1;
            let body = if is_head {
                Vec::new()
            } else {
                let mut buf = vec![0u8; chunk_len as usize];
                if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
                    return text_response(500, "Read failed");
                }
                buf
            };
            let mut res = Response::from_data(body).with_status_code(StatusCode(206));
            if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()) {
                res.add_header(h);
            }
            if let Ok(h) = Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]) {
                res.add_header(h);
            }
            if let Ok(h) = Header::from_bytes(
                &b"Content-Range"[..],
                format!("bytes {start}-{end}/{total}").as_bytes(),
            ) {
                res.add_header(h);
            }
            if let Ok(h) =
                Header::from_bytes(&b"Content-Length"[..], chunk_len.to_string().as_bytes())
            {
                res.add_header(h);
            }
            if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], cache_control.as_bytes()) {
                res.add_header(h);
            }
            return res;
        }
        let mut res = Response::from_data(Vec::new()).with_status_code(StatusCode(416));
        if let Ok(h) =
            Header::from_bytes(&b"Content-Range"[..], format!("bytes */{total}").as_bytes())
        {
            res.add_header(h);
        }
        return res;
    }

    let body = if is_head {
        Vec::new()
    } else {
        let mut buf = Vec::with_capacity(total.min(16 * 1024 * 1024) as usize);
        if file.read_to_end(&mut buf).is_err() {
            return text_response(500, "Read failed");
        }
        buf
    };
    let mut res = Response::from_data(body).with_status_code(StatusCode(200));
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()) {
        res.add_header(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]) {
        res.add_header(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Content-Length"[..], total.to_string().as_bytes()) {
        res.add_header(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], cache_control.as_bytes()) {
        res.add_header(h);
    }
    res
}

fn handle_local_status() -> Response<Cursor<Vec<u8>>> {
    let root = triage_root();
    let status_path = cache_dir().join("local-sync-status.json");
    let raw = fs::read(status_path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let has_native = Command::new("which")
        .arg("xdg-open")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    json_response(
        200,
        &json!({
            "available": true,
            "localRoot": root.to_string_lossy(),
            "lastSyncAt": raw.as_ref().and_then(|v| v.get("finishedAt")).cloned().unwrap_or(Value::Null),
            "totalFiles": raw.as_ref().and_then(|v| v.get("totalFiles")).and_then(|v| v.as_u64()).unwrap_or(0),
            "totalBytes": raw.as_ref().and_then(|v| v.get("totalBytes")).and_then(|v| v.as_u64()).unwrap_or(0),
            "hasNativeOpen": has_native,
        }),
    )
}

fn handle_local_tree(query: &str) -> Response<Cursor<Vec<u8>>> {
    let params = parse_query(query);
    let req_path = params.get("path").map(|s| s.as_str()).unwrap_or("");
    if req_path.is_empty() {
        return json_response(400, &json!({ "error": "MISSING_PATH" }));
    }
    let bytes = match fs::read(cache_dir().join("drive-tree.json")) {
        Ok(b) => b,
        Err(_) => return json_response(404, &json!({ "error": "TREE_NOT_SYNCED" })),
    };
    let parsed: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return json_response(500, &json!({ "error": "BAD_TREE_CACHE" })),
    };
    let folder = parsed
        .get("folders")
        .and_then(|f| f.get(req_path))
        .cloned()
        .unwrap_or_else(|| json!({ "folderId": null, "files": [] }));
    json_response(200, &folder)
}

fn handle_open_native(req: &mut tiny_http::Request) -> Response<Cursor<Vec<u8>>> {
    let mut body = String::new();
    if req.as_reader().read_to_string(&mut body).is_err() {
        return json_response(400, &json!({ "ok": false, "error": "BAD_BODY" }));
    }
    let parsed: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(_) => return json_response(400, &json!({ "ok": false, "error": "INVALID_JSON" })),
    };
    let file_id = match parsed.get("fileId").and_then(|v| v.as_str()) {
        Some(id) if !id.is_empty() && id.len() < 200 => id,
        _ => return json_response(400, &json!({ "ok": false, "error": "INVALID_FILE_ID" })),
    };
    let (path, _) = match resolve_manifest_file(file_id) {
        Some(pair) => pair,
        None => return json_response(404, &json!({ "ok": false, "error": "NOT_IN_LOCAL_MIRROR" })),
    };
    match Command::new("xdg-open").arg(&path).spawn() {
        Ok(_) => json_response(200, &json!({ "ok": true })),
        Err(_) => json_response(500, &json!({ "ok": false, "error": "OPEN_FAILED" })),
    }
}

fn handle_local_sync() -> Response<Cursor<Vec<u8>>> {
    if std::env::var("TRIAGE_PASSWORD").unwrap_or_default().is_empty() {
        return json_response(
            200,
            &json!({
                "ok": false,
                "message": "Run `node scripts/sync-local.mjs --seed` in terminal with TRIAGE_PASSWORD set (Tauri never stores your password on disk)."
            }),
        );
    }
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let script = std::env::var_os("TRIAGE_SYNC_SCRIPT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            home.join("Desktop/Workspaces/Projects/Triage CRM/scripts/sync-local.mjs")
        });
    if !script.is_file() {
        return json_response(
            200,
            &json!({ "ok": false, "message": "sync-local.mjs script not found." }),
        );
    }
    match Command::new("node").arg(&script).arg("--seed").output() {
        Ok(out) if out.status.success() => {
            json_response(200, &json!({ "ok": true, "message": "Local folder synced with Drive." }))
        }
        Ok(out) => json_response(
            200,
            &json!({
                "ok": false,
                "message": String::from_utf8_lossy(&out.stderr).trim().chars().take(180).collect::<String>()
            }),
        ),
        Err(_) => json_response(200, &json!({ "ok": false, "message": "Could not run node sync script." })),
    }
}

fn proxy_api(req: &mut tiny_http::Request, client: &Client, raw_url: &str) -> Response<Cursor<Vec<u8>>> {
    let target = format!("{UPSTREAM_BASE}{raw_url}");
    let method = Method::from_bytes(req.method().as_str().as_bytes()).unwrap_or(Method::GET);

    let mut headers = HeaderMap::new();
    for h in req.headers() {
        let name = h.field.as_str().as_str();
        if name.eq_ignore_ascii_case("host")
            || name.eq_ignore_ascii_case("content-length")
            || name.eq_ignore_ascii_case("connection")
            || name.eq_ignore_ascii_case("accept-encoding")
        {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            HeaderName::from_bytes(name.as_bytes()),
            HeaderValue::from_str(h.value.as_str()),
        ) {
            headers.append(hn, hv);
        }
    }

    let mut body = Vec::new();
    if method == Method::POST || method == Method::PUT || method == Method::PATCH || method == Method::DELETE {
        let _ = req.as_reader().read_to_end(&mut body);
    }

    let mut builder = client.request(method, target).headers(headers);
    if !body.is_empty() {
        builder = builder.body(body);
    }

    match builder.send() {
        Ok(up) => {
            let status = up.status().as_u16();
            let up_headers = up.headers().clone();
            let bytes = up.bytes().map(|b| b.to_vec()).unwrap_or_default();
            let mut res = Response::from_data(bytes).with_status_code(StatusCode(status));
            for (k, v) in up_headers.iter() {
                let name = k.as_str();
                if name.eq_ignore_ascii_case("transfer-encoding")
                    || name.eq_ignore_ascii_case("content-encoding")
                    || name.eq_ignore_ascii_case("content-length")
                    || name.eq_ignore_ascii_case("connection")
                {
                    continue;
                }
                if name.eq_ignore_ascii_case("set-cookie") {
                    if let Ok(raw_cookie) = v.to_str() {
                        // Strip `; Secure` strictly on loopback HTTP so WebKitGTK retains the HttpOnly session cookie
                        let cleaned = raw_cookie
                            .split(';')
                            .filter(|part| !part.trim().eq_ignore_ascii_case("secure"))
                            .collect::<Vec<_>>()
                            .join(";");
                        if let Ok(h) = Header::from_bytes(name.as_bytes(), cleaned.as_bytes()) {
                            res.add_header(h);
                        }
                    }
                    continue;
                }
                if let Ok(h) = Header::from_bytes(name.as_bytes(), v.as_bytes()) {
                    res.add_header(h);
                }
            }
            res
        }
        Err(_) => json_response(
            503,
            &json!({ "error": "OFFLINE", "message": "Offline — could not reach Triage cloud API." }),
        ),
    }
}

fn serve_static(req: &tiny_http::Request, web_dist: &Path, path_str: &str) -> Response<Cursor<Vec<u8>>> {
    let rel = path_str.trim_start_matches('/');
    let root = match fs::canonicalize(web_dist) {
        Ok(r) => r,
        Err(_) => return text_response(500, "Bundled web_dist missing"),
    };

    if !rel.is_empty() {
        let mut candidate = root.clone();
        let mut safe = true;
        for comp in Path::new(rel).components() {
            match comp {
                Component::Normal(seg) => candidate.push(seg),
                _ => {
                    safe = false;
                    break;
                }
            }
        }
        if safe {
            if let Ok(canon) = fs::canonicalize(&candidate) {
                if canon.starts_with(&root) && canon.is_file() {
                    let mime = mime_for_path(&canon);
                    let cc = if rel.starts_with("assets/") {
                        "public, max-age=31536000, immutable"
                    } else {
                        "no-cache"
                    };
                    return serve_file_with_range(req, &canon, mime, cc);
                }
            }
        }
        if rel.starts_with("assets/") {
            return text_response(404, "Asset not found");
        }
    }

    let index = root.join("index.html");
    serve_file_with_range(req, &index, "text/html; charset=utf-8", "no-cache")
}

pub fn start_loopback_server(web_dist: PathBuf) -> Result<(), String> {
    let server = Arc::new(Server::http(LOOPBACK_ADDR).map_err(|e| format!("bind failed: {e}"))?);
    let client = Arc::new(
        Client::builder()
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| format!("http client failed: {e}"))?,
    );
    let dist_root = Arc::new(web_dist);

    // 4 lightweight worker threads so local PDF Range reads never wait behind cloud API calls
    for _ in 0..4 {
        let srv = Arc::clone(&server);
        let cli = Arc::clone(&client);
        let dist = Arc::clone(&dist_root);
        std::thread::spawn(move || {
            for mut req in srv.incoming_requests() {
                if !is_allowed_host_and_origin(&req) {
                    let _ = req.respond(text_response(403, "Forbidden origin"));
                    continue;
                }
                let raw_url = req.url().to_string();
                let (path_str, query) = split_path_query(&raw_url);

                let response = if path_str == "/local/status" {
                    handle_local_status()
                } else if path_str == "/local/tree" {
                    handle_local_tree(query)
                } else if let Some(encoded_id) = path_str.strip_prefix("/local/files/") {
                    let id = percent_decode_str(encoded_id)
                        .decode_utf8_lossy()
                        .into_owned();
                    match resolve_manifest_file(&id) {
                        Some((file_path, mime)) => {
                            serve_file_with_range(&req, &file_path, &mime, "private, max-age=60")
                        }
                        None => json_response(404, &json!({ "error": "NOT_FOUND_LOCAL" })),
                    }
                } else if path_str == "/local/open-native" && req.method().as_str() == "POST" {
                    handle_open_native(&mut req)
                } else if path_str == "/local/sync" && req.method().as_str() == "POST" {
                    handle_local_sync()
                } else if path_str == "/api" || path_str.starts_with("/api/") {
                    proxy_api(&mut req, &cli, &raw_url)
                } else {
                    serve_static(&req, &dist, path_str)
                };

                let _ = req.respond(response);
            }
        });
    }

    Ok(())
}
