#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, io::{BufRead, BufReader, Write}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::Mutex};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, menu::{Menu, MenuItem, PredefinedMenuItem}, tray::{TrayIconBuilder, TrayIconEvent, MouseButton, MouseButtonState}};
#[cfg(windows)]
use tauri::menu::CheckMenuItem;
use tauri_plugin_window_state::StateFlags;

/// The visible product name. The existing data directory and executable identity are used for upgrades.
const DISPLAY_NAME: &str = "Tevhid AI Atölye";
mod external_links;
#[cfg(windows)]
mod browser;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

struct Service(Mutex<Option<Child>>);
#[cfg(windows)]
struct ServiceJob(Mutex<Option<OwnedHandle>>);
#[cfg(windows)]
mod window_identity;
#[cfg(windows)]
mod win_key;

#[cfg(windows)]
fn process_job(child: &Child) -> Result<OwnedHandle, Box<dyn std::error::Error>> {
    use windows_sys::Win32::System::JobObjects::*;
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() { return Err(std::io::Error::last_os_error().into()); }
        let owned = OwnedHandle::from_raw_handle(job);
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits as *const _ as *const _, std::mem::size_of_val(&limits) as u32) == 0
            || AssignProcessToJobObject(job, child.as_raw_handle()) == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(owned)
    }
}

fn hidden(command: &mut Command) -> &mut Command {
    #[cfg(windows)] command.creation_flags(0x08000000);
    command
}

fn reveal(app: &tauri::AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show(); let _ = window.unminimize(); let _ = window.set_focus();
    }
}

fn requested_window(args: &[String]) -> Option<&str> {
    args.windows(2).find_map(|pair| {
        if pair[0] == "--show" && matches!(pair[1].as_str(), "chats" | "workspace") { Some(pair[1].as_str()) } else { None }
    })
}

#[cfg(windows)]
fn write_service(app: &tauri::AppHandle, event: &serde_json::Value) {
    if let Some(child) = app.state::<Service>().0.lock().unwrap().as_mut() {
        if let Some(stdin) = child.stdin.as_mut() { let _ = writeln!(stdin, "{event}"); }
    }
}

/// A clicked toast's link (`--open-link <link>`, see window_identity::register_link_scheme).
fn requested_link(args: &[String]) -> Option<&str> {
    args.windows(2).find_map(|pair| if pair[0] == "--open-link" { Some(pair[1].as_str()) } else { None })
}

/// The service checks the link and opens its Workshop screen (desktop/service/toast.mjs).
fn open_link(app: &tauri::AppHandle, link: &str) {
    let event = serde_json::json!({ "type": "open-link", "link": link });
    if let Some(child) = app.state::<Service>().0.lock().unwrap().as_mut() {
        if let Some(stdin) = child.stdin.as_mut() { let _ = writeln!(stdin, "{event}"); }
    }
}

fn recall_open_windows(app: &tauri::AppHandle) {
    // Closing Workspace hides it; minimizing preserves its visible/open state.
    if app.get_webview_window("workspace").is_some_and(|window| window.is_visible().unwrap_or(false)) {
        reveal(app, "workspace");
    }
    reveal(app, "chats");
}

#[cfg(windows)]
fn publish_shortcut(app: &tauri::AppHandle, request_id: Option<&str>, error: Option<String>) {
    let available = app.try_state::<win_key::WinKeyShortcut>().is_some();
    let enabled = app.try_state::<win_key::WinKeyShortcut>().is_some_and(|shortcut| shortcut.enabled());
    if let Some(item) = app.try_state::<CheckMenuItem<tauri::Wry>>() { let _ = item.set_checked(enabled); }
    let event = serde_json::json!({ "type": "native-settings", "requestId": request_id, "available": available, "winKey": enabled && available, "error": error });
    if let Some(child) = app.state::<Service>().0.lock().unwrap().as_mut() {
        if let Some(stdin) = child.stdin.as_mut() { let _ = writeln!(stdin, "{event}"); }
    }
}

#[cfg(windows)]
fn set_shortcut(app: &tauri::AppHandle, enabled: bool, request_id: Option<&str>) {
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let shortcut = app.try_state::<win_key::WinKeyShortcut>().ok_or("Windows shortcut unavailable")?;
        let folder = app.path().app_config_dir()?;
        fs::create_dir_all(&folder)?;
        fs::write(folder.join("windows-key.json"), if enabled { "true" } else { "false" })?;
        shortcut.set_enabled(enabled);
        if let Some(item) = app.try_state::<CheckMenuItem<tauri::Wry>>() { item.set_checked(enabled)?; }
        Ok(())
    })();
    publish_shortcut(app, request_id, result.err().map(|error| error.to_string()));
}

#[cfg(windows)]
fn start_file_drag(app: &tauri::AppHandle, paths: Vec<PathBuf>) {
    let Some(window) = app.get_webview_window("workspace") else { return };
    let _ = app.run_on_main_thread(move || {
        let callback_window = window.clone();
        let result = drag::start_drag(
            &window, drag::DragItem::Files(paths),
            drag::Image::Raw(include_bytes!("../icons/32x32.png").to_vec()),
            move |result, _| {
                let detail = serde_json::json!({ "dropped": matches!(result, drag::DragResult::Dropped) });
                let _ = callback_window.eval(format!("window.dispatchEvent(new CustomEvent('atolye-native-drag-result',{{detail:{detail}}}))"));
            }, drag::Options::default(),
        );
        if let Err(error) = result {
            let detail = serde_json::json!({ "dropped": false, "error": error.to_string() });
            let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('atolye-native-drag-result',{{detail:{detail}}}))"));
        }
    });
}

/// Copies a folder tree, keeping files that are already there (a person's own work is never overwritten).
fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() { copy_tree(&entry.path(), &target)?; }
        else if !target.exists() { fs::copy(entry.path(), &target)?; }
    }
    Ok(())
}

/// A fresh install has no Workshop folder yet. The installer carries one (resources `workshop/`, staged by
/// desktop/prepare.mjs); the first run copies it to Documents\Tevhid Oyun Atölyesi, where the person's own
/// work then lives. Later installs leave that folder as it is.
fn seeded_workshop(app: &tauri::AppHandle) -> Option<PathBuf> {
    let target = app.path().document_dir().ok()?.join("Tevhid Oyun Atölyesi");
    if target.join("workspace/workspace.json").is_file() { return Some(target); }
    let resource_dir = app.path().resource_dir().ok()?;
    let source = PathBuf::from(resource_dir.to_string_lossy().trim_start_matches(r"\\?\")).join("workshop");
    if !source.join("workspace/workspace.json").is_file() { return None; }
    copy_tree(&source, &target).ok()?;
    Some(target)
}

/// The data identifier was com.mrmak.workspace (from the Mr. Mak template) until 2026-10-23. Its settings
/// (the Workshop folder, the Windows key, a developer's mark), WebView storage and icons are copied once
/// to the new identifier's folders, so an update keeps them. Files already there (a developer's mark
/// written by deploy-local) are kept; a marker stops it from running again.
fn carry_old_identity(app: &tauri::AppHandle) {
    for dir in [app.path().app_config_dir(), app.path().app_local_data_dir()].into_iter().flatten() {
        let Some(old) = dir.parent().map(|parent| parent.join("com.mrmak.workspace")) else { continue };
        let marker = dir.join("eski-kimlikten-tasindi.txt");
        if old.is_dir() && !marker.exists() && copy_tree(&old, &dir).is_ok() { let _ = fs::write(&marker, old.to_string_lossy().as_bytes()); }
    }
}

fn repo_path(app: &tauri::AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let config = app.path().app_config_dir()?.join("repository.json");
    let args: Vec<String> = std::env::args().collect();
    let supplied = args.iter().position(|v| v == "--repo").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let saved = fs::read_to_string(&config).ok().and_then(|s| serde_json::from_str::<String>(&s).ok()).map(PathBuf::from);
    let current = std::env::current_dir().ok();
    // The first of these that is a Workshop folder; a stale one (a moved or copied folder) is skipped.
    let mut selected = [supplied, saved, current].into_iter().flatten()
        .find(|root| root.join("workspace/workspace.json").is_file())
        .or_else(|| seeded_workshop(app));
    loop {
        if let Some(ref root) = selected {
            if root.join("workspace/workspace.json").is_file() {
                fs::create_dir_all(config.parent().unwrap())?;
                fs::write(&config, serde_json::to_string(&root.to_string_lossy())?)?;
                return Ok(root.to_owned());
            }
        }
        selected = rfd::FileDialog::new().set_title(format!("{DISPLAY_NAME} çalışma klasörünü seçin")).pick_folder();
        if selected.is_none() { return Err("Atölye klasörü seçilmedi".into()); }
        if !selected.as_ref().unwrap().join("workspace/workspace.json").is_file() {
            rfd::MessageDialog::new().set_title(format!("{DISPLAY_NAME} çalışma klasörünü seçin")).set_description("İçinde workspace/workspace.json bulunan depo klasörünü seçin.").show();
        }
    }
}

/// Native drops expose every original file/folder path. Keep Workspace's
/// browser drop handler for imports, and use this only in windows that hold chats.
fn forward_file_drops(window: &tauri::WebviewWindow) {
    let drop_window = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::DragDrop(event) = event {
            let scale = drop_window.scale_factor().unwrap_or(1.0);
            let detail = match event {
                tauri::DragDropEvent::Enter { paths, position } => serde_json::json!({ "phase": "enter", "paths": paths, "x": position.x / scale, "y": position.y / scale }),
                tauri::DragDropEvent::Over { position } => serde_json::json!({ "phase": "over", "x": position.x / scale, "y": position.y / scale }),
                tauri::DragDropEvent::Drop { paths, position } => serde_json::json!({ "phase": "drop", "paths": paths, "x": position.x / scale, "y": position.y / scale }),
                tauri::DragDropEvent::Leave => serde_json::json!({ "phase": "leave" }),
                _ => return,
            };
            let _ = drop_window.eval(format!("window.dispatchEvent(new CustomEvent('atolye-file-drop',{{detail:{detail}}}))"));
        }
    });
}

/// Tells the service a chat's own window is gone: the chat goes back to the Workshop's list.
fn chat_window_closed(app: &tauri::AppHandle, id: &str) {
    let event = serde_json::json!({ "type": "chat-window-closed", "id": id });
    if let Some(child) = app.state::<Service>().0.lock().unwrap().as_mut() {
        if let Some(stdin) = child.stdin.as_mut() { let _ = writeln!(stdin, "{event}"); }
    }
}

/// A chat dropped outside the Workshop opens where it was dropped, kept on that screen.
fn place_at_cursor(app: &tauri::AppHandle, window: &tauri::WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let cursor = app.cursor_position()?;
    let size = window.outer_size()?;
    let (mut x, mut y) = (cursor.x as i32 - size.width as i32 / 2, cursor.y as i32 - 18);
    if let Some(monitor) = app.monitor_from_point(cursor.x, cursor.y)? {
        let area = monitor.work_area();
        x = x.min(area.position.x + area.size.width as i32 - size.width as i32).max(area.position.x);
        y = y.min(area.position.y + area.size.height as i32 - size.height as i32).max(area.position.y);
    }
    window.set_position(tauri::PhysicalPosition::new(x, y))?;
    Ok(())
}

/// One chat in a window of its own (desktop/service/server.mjs). Unlike the two main windows it really
/// closes, and the chat goes on in the Workshop. It shares the Chats window's taskbar identity.
fn open_chat_window(app: &tauri::AppHandle, id: &str, url: &str, title: &str, at_cursor: bool) -> Result<(), Box<dyn std::error::Error>> {
    let label = format!("chat-{id}");
    if app.get_webview_window(&label).is_some() { reveal(app, &label); return Ok(()); }
    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url.parse()?))
        .on_new_window(|url, _| external_links::open_popup(url))
        .visible(false).title(title).inner_size(820.0, 860.0).min_inner_size(420.0, 420.0)
        .theme(Some(tauri::Theme::Dark)).background_color(tauri::webview::Color(12, 13, 16, 255)).build()?;
    forward_file_drops(&window);
    #[cfg(windows)]
    window_identity::set_window(&window)?;
    if at_cursor { place_at_cursor(app, &window)?; }
    let handle = app.clone();
    let chat = id.to_owned();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { .. } = event { chat_window_closed(&handle, &chat); }
    });
    window.show()?; window.set_focus()?;
    Ok(())
}

fn make_windows(app: &tauri::AppHandle, workspace: &str, chats: &str) -> Result<(), Box<dyn std::error::Error>> {
    let (mut x, mut y, mut width, mut height) = (0.0, 0.0, 1440.0, 900.0);
    if let Some(monitor) = app.primary_monitor()? {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        x = area.position.x as f64 / scale; y = area.position.y as f64 / scale;
        width = area.size.width as f64 / scale; height = area.size.height as f64 / scale;
    }
    let chat_width = (width * 0.27).clamp(360.0, 560.0);
    let workspace_window = WebviewWindowBuilder::new(app, "workspace", WebviewUrl::External(workspace.parse()?))
        .on_new_window(|url, _| external_links::open_popup(url))
        .disable_drag_drop_handler().visible(false)
        .title(DISPLAY_NAME).inner_size((width - chat_width - 8.0).max(500.0), (height - 6.0).max(450.0))
        .position(x + chat_width + 6.0, y + 2.0).min_inner_size(500.0, 400.0)
        .theme(Some(tauri::Theme::Dark)).background_color(tauri::webview::Color(12, 13, 16, 255)).build()?;
    let chats_window = WebviewWindowBuilder::new(app, "chats", WebviewUrl::External(chats.parse()?))
        .on_new_window(|url, _| external_links::open_popup(url))
        .visible(false)
        .title(format!("{DISPLAY_NAME} — Sohbetler")).inner_size(chat_width, (height - 6.0).max(450.0))
        .position(x + 2.0, y + 2.0).min_inner_size(330.0, 420.0)
        .theme(Some(tauri::Theme::Dark)).background_color(tauri::webview::Color(12, 13, 16, 255)).build()?;
    forward_file_drops(&chats_window);
    let args: Vec<String> = std::env::args().collect();
    let selected = requested_window(&args);
    for window in [workspace_window, chats_window] {
        #[cfg(windows)]
        window_identity::set_window(&window)?;
        let handle = window.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close(); let _ = handle.hide();
            }
        });
        if selected.is_none() || selected == Some(window.label()) { window.show()?; }
    }
    #[cfg(windows)]
    window_identity::refresh_shortcuts(app);
    Ok(())
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.manage(browser::Browser::default());
    let result = builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|arg| arg == "--quit") { app.exit(0); }
            else if let Some(link) = requested_link(&args) { open_link(app, link); }
            else if let Some(label) = requested_window(&args) { reveal(app, label); }
            else { reveal(app, "workspace"); reveal(app, "chats"); }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED).build())
        .manage(Service(Mutex::new(None)))
        .setup(|app| {
            if std::env::args().any(|arg| arg == "--quit") { app.handle().exit(0); return Ok(()); }
            carry_old_identity(app.handle());
            #[cfg(windows)]
            window_identity::initialize(app.handle())?;
            let repo = repo_path(app.handle())?;
            // WebView/Tauri canonical paths can carry the Windows extended-path
            // prefix. Node's entrypoint resolver needs a normal drive path.
            let resource_dir = app.path().resource_dir()?;
            let runtime = PathBuf::from(resource_dir.to_string_lossy().trim_start_matches(r"\\?\")).join("runtime");
            let bundled_node = runtime.join(if cfg!(windows) { "node.exe" } else { "node" });
            let (node, script, ui) = if bundled_node.is_file() {
                (bundled_node, runtime.join("service/main.mjs"), runtime.join("ui"))
            } else {
                (PathBuf::from("node"), repo.join("desktop/service/main.mjs"), repo.join("dist"))
            };
            let logs = app.path().app_log_dir()?; fs::create_dir_all(&logs)?;
            let log = fs::OpenOptions::new().create(true).append(true).open(logs.join("service.log"))?;
            let mut command = Command::new(node);
            command.arg(script).arg("--repo").arg(&repo).arg("--ui").arg(ui).current_dir(&repo)
                .env("ATOLYE_PARENT_PID", std::process::id().to_string()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::from(log));
            // A toast may open a Workshop screen when clicked once its link scheme is registered.
            #[cfg(windows)]
            command.env("ATOLYE_NATIVE_BROWSER", "1");
            #[cfg(windows)]
            command.env("ATOLYE_TOAST_LINKS", if window_identity::register_link_scheme(app.handle()) { "1" } else { "0" });
            // Started by a clicked toast while the app was closed: the service opens on that screen.
            let args: Vec<String> = std::env::args().collect();
            if let Some(link) = requested_link(&args) { command.arg("--open-link").arg(link); }
            let mut child = hidden(&mut command).spawn()?;
            // The job contains only this app's service and descendants. Quitting
            // or a host crash cannot leave managed CLI/MCP processes behind.
            #[cfg(windows)]
            app.manage(ServiceJob(Mutex::new(Some(process_job(&child)?))));
            let stdout = child.stdout.take().ok_or("Service output unavailable")?;
            *app.state::<Service>().0.lock().unwrap() = Some(child);
            let app_handle = app.handle().clone();
            let started = std::time::Instant::now();
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    let Ok(event) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                    match event["type"].as_str().unwrap_or("") {
                        #[cfg(windows)]
                        "native-settings" => {
                            if let Some(enabled) = event["winKey"].as_bool() {
                                let handle = app_handle.clone();
                                let request_id = event["requestId"].as_str().map(str::to_owned);
                                let _ = app_handle.run_on_main_thread(move || set_shortcut(&handle, enabled, request_id.as_deref()));
                            }
                        },
                        #[cfg(windows)]
                        "browser" => browser::receive(&app_handle, event),
                        "ready" => {
                            let handle = app_handle.clone();
                            let workspace = event["workspace"].as_str().unwrap_or("").to_owned();
                            let chats = event["chats"].as_str().unwrap_or("").to_owned();
                            let _ = app_handle.run_on_main_thread(move || {
                                if let Err(error) = make_windows(&handle, &workspace, &chats) {
                                    rfd::MessageDialog::new().set_title(format!("{DISPLAY_NAME} açılamadı")).set_description(error.to_string()).show(); handle.exit(1);
                                }
                            });
                        },
                        "window" => {
                            let label = event["window"].as_str().unwrap_or("");
                            if let Some(window) = app_handle.get_webview_window(label) {
                                match event["action"].as_str().unwrap_or("") {
                                    "show" => reveal(&app_handle, label),
                                    "hide" => { let _ = window.hide(); },
                                    "minimize" => { let _ = window.minimize(); },
                                    "pin" => { let _ = window.set_always_on_top(event["value"].as_bool().unwrap_or(false)); },
                                    "zoom" => { let _ = window.set_zoom(event["value"].as_f64().unwrap_or(1.0).clamp(0.5, 2.0)); },
                                    "title" => { let _ = window.set_title(event["value"].as_str().unwrap_or("")); },
                                    _ => {}
                                }
                            }
                        },
                        "chat-window" => {
                            let handle = app_handle.clone();
                            let id = event["id"].as_str().unwrap_or("").to_owned();
                            if event["action"] == "open" {
                                let url = event["url"].as_str().unwrap_or("").to_owned();
                                let title = event["title"].as_str().unwrap_or("").to_owned();
                                let at_cursor = event["atCursor"].as_bool().unwrap_or(false);
                                let _ = app_handle.run_on_main_thread(move || {
                                    if let Err(error) = open_chat_window(&handle, &id, &url, &title, at_cursor) {
                                        eprintln!("Chat window: {error}");
                                        chat_window_closed(&handle, &id);
                                    }
                                });
                            } else {
                                let _ = app_handle.run_on_main_thread(move || {
                                    if let Some(window) = handle.get_webview_window(&format!("chat-{id}")) { let _ = window.destroy(); }
                                });
                            }
                        },
                        #[cfg(windows)]
                        "recycle-file" => {
                            if let Some(file) = event["path"].as_str() {
                                if let Some(window) = app_handle.get_webview_window("workspace") {
                                    let file = file.to_owned();
                                    std::thread::spawn(move || {
                                        let detail = match trash::delete(&file) {
                                            Ok(()) => serde_json::json!({ "path": file, "recycled": true }),
                                            Err(error) => serde_json::json!({ "path": file, "recycled": false, "error": error.to_string() }),
                                        };
                                        let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('atolye-recycle-result',{{detail:{detail}}}))"));
                                    });
                                }
                            }
                        },
                        // Güncelleme: the service downloaded a newer setup from the Workshop's GitHub releases.
                        // It starts here, outside the service's job (which dies with the app), in passive update
                        // mode: a progress bar, then /R starts the updated Workshop again.
                        "update-install" => {
                            if let Some(file) = event["file"].as_str().filter(|file| file.to_lowercase().ends_with("-setup.exe") && Path::new(file).is_file()) {
                                if Command::new(file).args(["/P", "/UPDATE", "/R"]).spawn().is_ok() { app_handle.exit(0); }
                            }
                        },
                        #[cfg(windows)]
                        "dictate" => win_key::voice_typing(),
                        // macOS Dictation writes into the focused chat box, as Edit › Start Dictation does.
                        #[cfg(target_os = "macos")]
                        "dictate" => { let _ = app_handle.run_on_main_thread(start_dictation); },
                        #[cfg(windows)]
                        "drag-files" => {
                            if let Some(paths) = event["paths"].as_array() {
                                let paths: Vec<PathBuf> = paths.iter().filter_map(|p| p.as_str().map(PathBuf::from)).collect();
                                if !paths.is_empty() { start_file_drag(&app_handle, paths); }
                            }
                        },
                        "pick-files" => {
                            let label = event["window"].as_str().unwrap_or("chats").to_owned();
                            if let (Some(window), Some(request_id)) = (app_handle.get_webview_window(&label), event["requestId"].as_str()) {
                                let request_id = request_id.to_owned();
                                let start = event["start"].as_str().map(PathBuf::from).filter(|path| path.is_dir());
                                std::thread::spawn(move || {
                                    let mut dialog = rfd::FileDialog::new().set_parent(&window).set_title("Dosya yollarını ekle");
                                    if let Some(start) = start { dialog = dialog.set_directory(start); }
                                    let paths = dialog.pick_files().unwrap_or_default();
                                    let detail = serde_json::json!({ "requestId": request_id, "paths": paths });
                                    let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('atolye-picked-files',{{detail:{detail}}}))"));
                                });
                            }
                        },
                        "pick-folder" => {
                            let label = event["window"].as_str().unwrap_or("chats").to_owned();
                            if let (Some(window), Some(request_id)) = (app_handle.get_webview_window(&label), event["requestId"].as_str()) {
                                let request_id = request_id.to_owned();
                                let start = event["start"].as_str().map(PathBuf::from).filter(|path| path.is_dir());
                                std::thread::spawn(move || {
                                    let mut dialog = rfd::FileDialog::new().set_parent(&window).set_title("Çalışma klasörünü seçin");
                                    if let Some(start) = start { dialog = dialog.set_directory(start); }
                                    let detail = serde_json::json!({ "requestId": request_id, "path": dialog.pick_folder() });
                                    let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('atolye-picked-folder',{{detail:{detail}}}))"));
                                });
                            }
                        },
                        "reveal" => {
                            if let Some(file) = event["path"].as_str() {
                                #[cfg(windows)]
                                let mut command = Command::new("explorer.exe");
                                #[cfg(target_os = "macos")]
                                let mut command = Command::new("/usr/bin/open");
                                #[cfg(not(any(windows, target_os = "macos")))]
                                let mut command = Command::new("xdg-open");
                                #[cfg(windows)]
                                if Path::new(file).is_dir() { command.arg(file); } else { command.arg(format!("/select,{}", file)); }
                                #[cfg(target_os = "macos")]
                                command.args(["-R", file]);
                                #[cfg(not(any(windows, target_os = "macos")))]
                                command.arg(Path::new(file).parent().unwrap_or(Path::new(file)));
                                let _ = hidden(&mut command).spawn();
                            }
                        },
                        _ => {}
                    }
                }
                // Quitting takes the service out first; still here, it stopped on its own. The Workshop starts
                // again so the chats do not go on showing work that nothing runs (a quick repeat stops instead).
                let stopped = app_handle.state::<Service>().0.lock().unwrap().take();
                if let Some(mut child) = stopped {
                    let _ = child.wait();
                    if app_handle.get_webview_window("workspace").is_some() {
                        if started.elapsed() > std::time::Duration::from_secs(60) { app_handle.request_restart(); }
                        else {
                            rfd::MessageDialog::new().set_title("Yerel servis durdu").set_description("Yerel servis açıldıktan hemen sonra durdu. Ayrıntılar için uygulamanın günlük klasöründeki service.log dosyasına bakın.").show();
                            app_handle.exit(1);
                        }
                        return;
                    }
                }
                if app_handle.get_webview_window("workspace").is_none() {
                    rfd::MessageDialog::new().set_title("Yerel servis başlamadı").set_description("Yerel servis pencereler açılmadan durdu. Ayrıntılar için uygulamanın günlük klasöründeki service.log dosyasına bakın.").show();
                    app_handle.exit(1);
                }
            });
            let workspace_item = MenuItem::with_id(app, "workspace", format!("{DISPLAY_NAME}’yi göster"), true, None::<&str>)?;
            let chats_item = MenuItem::with_id(app, "chats", "Sohbetleri göster", true, None::<&str>)?;
            let both_item = MenuItem::with_id(app, "both", "İki pencereyi de göster", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Çık ve terminalleri durdur", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&workspace_item, &chats_item, &both_item, &separator, &quit_item])?;
            #[cfg(windows)]
            {
                let preference = app.path().app_config_dir()?.join("windows-key.json");
                let enabled = fs::read_to_string(&preference).ok().and_then(|text| serde_json::from_str::<bool>(&text).ok()).unwrap_or(false);
                let shortcut = win_key::WinKeyShortcut::start(app.handle(), enabled);
                let available = shortcut.is_ok();
                if let Ok(shortcut) = shortcut { app.manage(shortcut); }
                let item = CheckMenuItem::with_id(app, "win-key", format!("Win tuşu {DISPLAY_NAME}’yi göstersin"), available, enabled && available, None::<&str>)?;
                menu.insert(&item, 3)?;
                app.manage(item);
                publish_shortcut(app.handle(), None, if available { None } else { Some("Windows kısayolu kaydedemedi.".into()) });
            }
            TrayIconBuilder::new().icon(app.default_window_icon().unwrap().clone()).tooltip(DISPLAY_NAME)
                .menu(&menu).show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "workspace" => reveal(app, "workspace"), "chats" => reveal(app, "chats"),
                    "both" => { reveal(app, "workspace"); reveal(app, "chats"); }, "quit" => app.exit(0),
                    #[cfg(windows)]
                    "win-key" => {
                        if let Some(item) = app.try_state::<CheckMenuItem<tauri::Wry>>() {
                            if let Ok(enabled) = item.is_checked() {
                                set_shortcut(app, enabled, None);
                            }
                        }
                    },
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| { if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event { reveal(tray.app_handle(), "chats"); } })
                .build(app)?;
            Ok(())
        }).build(tauri::generate_context!());
    match result {
        Ok(app) => app.run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                #[cfg(windows)]
                if let Some(shortcut) = app.try_state::<win_key::WinKeyShortcut>() { shortcut.shutdown(); }
                if let Some(mut child) = app.state::<Service>().0.lock().unwrap().take() {
                    if let Some(mut stdin) = child.stdin.take() { let _ = stdin.write_all(b"quit\n"); }
                    for _ in 0..80 { if child.try_wait().ok().flatten().is_some() { break; } std::thread::sleep(std::time::Duration::from_millis(100)); }
                    let _ = child.kill(); let _ = child.wait();
                }
                #[cfg(windows)]
                if let Some(job) = app.try_state::<ServiceJob>() { job.0.lock().unwrap().take(); }
            }
        }),
        Err(error) => { rfd::MessageDialog::new().set_title(format!("{DISPLAY_NAME} başlatılamadı")).set_description(error.to_string()).show(); }
    }
}

/// Starts macOS Dictation in the focused text box (the first responder), like Edit › Start Dictation.
#[cfg(target_os = "macos")]
fn start_dictation() {
    use objc2::{class, msg_send, runtime::AnyObject, sel};
    unsafe {
        let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let none: *mut AnyObject = std::ptr::null_mut();
        let _: bool = msg_send![app, sendAction: sel!(startDictation:), to: none, from: none];
    }
}
