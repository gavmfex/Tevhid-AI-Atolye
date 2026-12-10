use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    webview::{DownloadEvent, NewWindowFeatures, NewWindowResponse, PageLoadEvent, WebviewBuilder},
    AppHandle, LogicalPosition, LogicalSize, Manager, Position, Rect, Size, Url, Webview,
    WebviewUrl, WebviewWindowBuilder,
};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::{HSTRING, PCWSTR};

type Reply = Result<Value, String>;
const PAGE_SCRIPT: &str = include_str!("browser-page.js");
static POPUP_ID: AtomicUsize = AtomicUsize::new(1);

#[derive(Default)]
pub struct Browser(Mutex<HashMap<String, Tab>>);

struct Tab {
    view: Webview,
    parent: String,
    chat: String,
    fallback: bool,
    policy: Arc<Mutex<Policy>>,
    lock: Arc<Mutex<()>>,
}

#[derive(Default)]
struct Policy {
    allowed: Option<HashSet<String>>,
    blocked: Option<String>,
    loading: bool,
    download: Option<Download>,
}

struct Download {
    id: String,
    folder: PathBuf,
    path: Option<PathBuf>,
    sender: mpsc::Sender<Reply>,
}

fn send(app: &AppHandle, id: &str, result: Reply) {
    let event = match result {
        Ok(value) => json!({"type":"browser-result","requestId":id,"value":value}),
        Err(error) => json!({"type":"browser-result","requestId":id,"error":error}),
    };
    super::write_service(app, &event);
}

fn bad(message: &str) -> String {
    message.into()
}
fn field<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or("")
}

fn public_site(url: &Url) -> bool {
    let Some(host) = url.domain() else {
        return false;
    };
    let last = host.rsplit('.').next().unwrap_or("");
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && host.contains('.')
        && last.bytes().any(|byte| byte.is_ascii_alphabetic())
        && !matches!(
            last,
            "localhost" | "local" | "internal" | "test" | "invalid"
        )
}

fn origin(url: &Url) -> String {
    url.origin().ascii_serialization()
}

fn navigate_allowed(policy: &mut Policy, url: &Url) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    let ok = public_site(url)
        && policy
            .allowed
            .as_ref()
            .is_none_or(|grants| grants.contains(&origin(url)));
    if !ok {
        policy.blocked = Some(if public_site(url) {
            origin(url)
        } else {
            String::new()
        });
        policy.loading = false;
    }
    ok
}

fn blocked_navigation(policy: &Policy) -> Option<Reply> {
    policy.blocked.as_ref().map(|redirect| {
        if redirect.is_empty() {
            Err(bad("Yalnızca herkese açık HTTPS adresleri açılabilir."))
        } else {
            Ok(json!({"redirect": redirect}))
        }
    })
}

fn label(id: &str) -> String {
    format!("browser-{id}")
}
fn native_error(error: impl std::fmt::Display) -> String {
    format!("Tarayıcı: {error}")
}

fn download_destination(folder: &Path, suggested: &Path, id: &str) -> PathBuf {
    let name = suggested
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("dosya");
    let name = name.trim_end_matches(['.', ' ']);
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|ch| ch >= ' ' && !r#"<>:"/\|?*"#.contains(ch))
    };
    let stem = Path::new(name)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("");
    let device = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.starts_with("COM") || device.starts_with("LPT")) && device.len() == 4;
    let plain = folder.join(name);
    if !valid(name) || reserved || name.len() > 160 {
        return folder.join(format!("dosya-{id}"));
    }
    if !plain.exists() {
        return plain;
    }
    let extension = Path::new(name)
        .extension()
        .and_then(|part| part.to_str())
        .unwrap_or("");
    folder.join(if extension.is_empty() {
        format!("{stem}-{id}")
    } else {
        format!("{stem}-{id}.{extension}")
    })
}

fn download_event(policy: &Mutex<Policy>, event: DownloadEvent<'_>) -> bool {
    let mut policy = policy.lock().unwrap();
    let manual = policy.allowed.is_none();
    match event {
        DownloadEvent::Requested { url, destination } => {
            if !navigate_allowed(&mut policy, &url) {
                return false;
            }
            let Some(pending) = policy.download.as_mut() else {
                return manual;
            };
            if pending.path.is_some() {
                return false;
            }
            let chosen = download_destination(&pending.folder, destination, &pending.id);
            pending.path = Some(chosen.clone());
            *destination = chosen;
            true
        }
        DownloadEvent::Finished { path, success, .. } => {
            if policy
                .download
                .as_ref()
                .is_some_and(|pending| pending.path.is_some() && pending.path == path)
            {
                let pending = policy.download.take().unwrap();
                let _ = pending.sender.send(if success {
                    Ok(json!({"path":path}))
                } else {
                    Err(bad("İndirme tamamlanamadı."))
                });
            }
            true
        }
        _ => false,
    }
}

fn page_event(app: &AppHandle, id: &str, uri: &Url, loading: bool) {
    if uri.as_str() == "about:blank" || public_site(uri) {
        super::write_service(
            app,
            &json!({"type":"browser-page","tab":id,"url":uri.as_str(),"loading":loading}),
        );
    }
}

fn manual_popup(
    app: &AppHandle,
    parent: &str,
    folder: PathBuf,
    start: WebviewUrl,
    features: NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    let Some(owner) = app.get_webview_window(parent) else {
        return NewWindowResponse::Deny;
    };
    let builder = WebviewWindowBuilder::new(
        app,
        format!("browser-popup-{}", POPUP_ID.fetch_add(1, Ordering::Relaxed)),
        start,
    )
    .window_features(features)
    .data_directory(folder)
    .devtools(false)
    .title("Tarayıcı")
    .skip_taskbar(true)
    .on_navigation(|url| url.as_str() == "about:blank" || public_site(url))
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .on_page_load(|window, payload| {
        if let Some(host) = payload.url().host_str() {
            let _ = window.set_title(&format!("{host} — Tarayıcı"));
        }
    });
    match builder.owner(&owner).and_then(|builder| builder.build()) {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}

fn open(app: &AppHandle, id: &str, parent: &str, chat: &str) -> Reply {
    let window = app
        .get_window(parent)
        .ok_or_else(|| bad("Sohbet penceresi bulunamadı."))?;
    let start = WebviewUrl::External("about:blank".parse().map_err(native_error)?);
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(native_error)?
        .join("browser-profile");
    let policy = Arc::new(Mutex::new(Policy::default()));
    let popup_view: Arc<Mutex<Option<Webview>>> = Default::default();
    // Manual sign-in can use a popup with the same browser profile. Agent clicks stay in their assigned tab.
    macro_rules! configure {
        ($builder:expr) => {{
            let nav = policy.clone();
            let popup_guard = policy.clone();
            let popup = popup_view.clone();
            let popup_handle = app.clone();
            let popup_parent = parent.to_owned();
            let popup_start = start.clone();
            let popup_folder = folder.clone();
            let downloads = policy.clone();
            let loaded = policy.clone();
            let handle = app.clone();
            let tab_id = id.to_owned();
            let title_id = id.to_owned();
            let title_handle = app.clone();
            $builder
                .data_directory(folder.clone())
                .devtools(false)
                .disable_drag_drop_handler()
                .on_navigation(move |url| navigate_allowed(&mut nav.lock().unwrap(), url))
                .on_new_window(move |url, features| {
                    let manual = {
                        let mut state = popup_guard.lock().unwrap();
                        if !navigate_allowed(&mut state, &url) { return NewWindowResponse::Deny; }
                        state.allowed.is_none()
                    };
                    if manual {
                        return manual_popup(&popup_handle, &popup_parent, popup_folder.clone(), popup_start.clone(), features);
                    }
                    if let Some(view) = popup.lock().unwrap().as_ref().cloned() { let _ = view.navigate(url); }
                    NewWindowResponse::Deny
                })
                .on_document_title_changed(move |_, title| {
                    super::write_service(&title_handle, &json!({"type":"browser-page","tab":title_id,"title":title.chars().take(160).collect::<String>()}));
                })
                .on_download(move |_, event| download_event(&downloads, event))
                .on_page_load(move |_, payload| {
                    let loading = payload.event() == PageLoadEvent::Started;
                    loaded.lock().unwrap().loading = loading;
                    page_event(&handle, &tab_id, payload.url(), loading);
                })
        }};
    }
    let embedded = configure!(WebviewBuilder::new(label(id), start.clone()));
    let (view, fallback) = match window.add_child(
        embedded,
        LogicalPosition::new(16000.0, 16000.0),
        LogicalSize::new(960.0, 720.0),
    ) {
        Ok(view) => (view, false),
        Err(error) => {
            eprintln!("Embedded browser: {error}");
            let backup = configure!(WebviewWindowBuilder::new(app, label(id), start.clone()))
                .owner(
                    &app.get_webview_window(parent)
                        .ok_or_else(|| bad("Sohbet penceresi bulunamadı."))?,
                )
                .map_err(native_error)?
                .visible(false)
                .inner_size(960.0, 720.0)
                .decorations(false)
                .skip_taskbar(true)
                .resizable(false)
                .build()
                .map_err(native_error)?;
            (
                app.get_webview(backup.label())
                    .ok_or_else(|| bad("Tarayıcı penceresi bulunamadı."))?,
                true,
            )
        }
    };
    conceal(app, &view, fallback);
    *popup_view.lock().unwrap() = Some(view.clone());
    app.state::<Browser>().0.lock().unwrap().insert(
        id.into(),
        Tab {
            view,
            parent: parent.into(),
            chat: chat.into(),
            fallback,
            policy,
            lock: Default::default(),
        },
    );
    Ok(json!({"fallback":fallback}))
}

fn conceal(app: &AppHandle, view: &Webview, fallback: bool) {
    if fallback {
        if let Some(window) = app.get_webview_window(view.label()) {
            let _ = window.hide();
        }
    } else {
        let _ = view.hide();
    }
}

fn place(app: &AppHandle, event: &Value) -> Reply {
    let parent = field(event, "parent");
    let active = field(event, "tab");
    let chat = field(event, "chat");
    let window = app
        .get_window(parent)
        .ok_or_else(|| bad("Sohbet penceresi bulunamadı."))?;
    let state = app.state::<Browser>();
    let mut tabs = state.0.lock().unwrap();
    let mut fallback = false;
    for (id, item) in tabs.iter_mut() {
        if item.chat != chat {
            continue;
        }
        if id == active {
            fallback = item.fallback;
            if item.parent != parent {
                if item.fallback {
                    return Err(bad("Ayrı pencere modu için sekmeyi yeniden açın."));
                }
                item.view.reparent(&window).map_err(native_error)?;
                item.parent = parent.into();
            }
            let numbers = event["bounds"]
                .as_array()
                .filter(|values| values.len() == 4)
                .ok_or_else(|| bad("Panel yerleşimi geçersiz."))?;
            let n = |index: usize| numbers[index].as_f64().unwrap_or(0.0);
            if item.fallback {
                let window_origin = window.inner_position().map_err(native_error)?;
                let popup = app
                    .get_webview_window(item.view.label())
                    .ok_or_else(|| bad("Tarayıcı penceresi kapalı."))?;
                popup
                    .set_position(tauri::PhysicalPosition::new(
                        window_origin.x + n(0) as i32,
                        window_origin.y + n(1) as i32,
                    ))
                    .map_err(native_error)?;
                popup
                    .set_size(tauri::PhysicalSize::new(n(2) as u32, n(3) as u32))
                    .map_err(native_error)?;
                popup.show().map_err(native_error)?;
            } else {
                item.view
                    .set_bounds(Rect {
                        position: Position::Physical(tauri::PhysicalPosition::new(
                            n(0) as i32,
                            n(1) as i32,
                        )),
                        size: Size::Physical(tauri::PhysicalSize::new(n(2) as u32, n(3) as u32)),
                    })
                    .map_err(native_error)?;
                item.view.show().map_err(native_error)?;
            }
        } else if item.parent == parent {
            conceal(app, &item.view, item.fallback);
        }
    }
    Ok(json!({"fallback":fallback}))
}

fn cdp(view: &Webview, method: &str, params: Value) -> Reply {
    let (answer, receiver) = mpsc::channel();
    let method = method.to_owned();
    view.with_webview(move |platform| {
        let callback = answer.clone();
        let result = unsafe {
            platform.controller().CoreWebView2().and_then(|core| {
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                    move |status, output| {
                        let response = status
                            .map_err(native_error)
                            .and_then(|_| serde_json::from_str(&output).map_err(native_error));
                        let _ = callback.send(response);
                        Ok(())
                    },
                ));
                let method = HSTRING::from(method);
                let json = HSTRING::from(params.to_string());
                core.CallDevToolsProtocolMethod(
                    PCWSTR(method.as_ptr()),
                    PCWSTR(json.as_ptr()),
                    &handler,
                )
            })
        };
        if let Err(error) = result {
            let _ = answer.send(Err(native_error(error)));
        }
    })
    .map_err(native_error)?;
    receiver
        .recv_timeout(Duration::from_secs(7))
        .map_err(native_error)?
}

fn evaluate(view: &Webview, event: &Value) -> Reply {
    let frames = cdp(view, "Page.getFrameTree", json!({}))?;
    let frame = &frames["frameTree"]["frame"];
    if field(frame, "url") != field(event, "url") || frame["id"].is_null() {
        return Err(bad("Sayfa değişti, siteyi yeniden kontrol edin."));
    }
    let isolated = cdp(
        view,
        "Page.createIsolatedWorld",
        json!({"frameId":frame["id"],"worldName":"atolye-browser"}),
    )?;
    let params = json!({
        "expression":format!("{PAGE_SCRIPT}({event})"),
        "contextId":isolated["executionContextId"], "returnByValue":true, "userGesture":true,
    });
    let value = cdp(view, "Runtime.evaluate", params)?;
    if let Some(message) = value["result"]["value"]["error"].as_str() {
        return Err(message.into());
    }
    if value["exceptionDetails"].is_object() || value["result"]["value"].is_null() {
        return Err(bad("Sayfa işlemi tamamlanamadı."));
    }
    Ok(value["result"]["value"].clone())
}

fn wait_navigation(view: &Webview, policy: &Mutex<Policy>, before: &Url, desired: &Url) -> Reply {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(12) {
        let current = view.url().map_err(native_error)?;
        {
            let state = policy.lock().unwrap();
            if let Some(redirect) = blocked_navigation(&state) {
                return redirect;
            }
            if !state.loading
                && start.elapsed() > Duration::from_millis(240)
                && (&current != before || &current == desired)
            {
                return Ok(json!({"url":current.as_str()}));
            }
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    Err(bad("Sayfa zamanında yüklenmedi."))
}

fn history(view: &Webview, op: &str) -> Reply {
    let (reply, receiver) = mpsc::channel();
    let op = op.to_owned();
    view.with_webview(move |platform| {
        let result = unsafe {
            platform
                .controller()
                .CoreWebView2()
                .and_then(|core| match op.as_str() {
                    "back" => core.GoBack(),
                    "forward" => core.GoForward(),
                    _ => core.Reload(),
                })
        };
        let _ = reply.send(result.map_err(native_error));
    })
    .map_err(native_error)?;
    receiver
        .recv_timeout(Duration::from_secs(5))
        .map_err(native_error)??;
    Ok(Value::Null)
}

fn download(view: &Webview, policy: &Mutex<Policy>, event: &Value) -> Reply {
    let inspected = evaluate(view, event)?;
    let url: Url = field(&inspected, "source").parse().map_err(native_error)?;
    let request_id = field(event, "requestId");
    let (sender, receiver) = mpsc::channel();
    {
        let mut state = policy.lock().unwrap();
        if !navigate_allowed(&mut state, &url) {
            return blocked_navigation(&state)
                .unwrap_or_else(|| Err(bad("İndirme sitesine izin gerekiyor.")));
        }
        state.download = Some(Download {
            id: request_id.into(),
            folder: PathBuf::from(field(event, "destination")),
            path: None,
            sender,
        });
    }
    let target = json!(url.as_str());
    let frames = cdp(view, "Page.getFrameTree", json!({}));
    let result = frames.and_then(|frames| {
        let frame = &frames["frameTree"]["frame"];
        if field(frame, "url") != field(event, "url") || frame["id"].is_null() {
            return Err(bad("Sayfa değişti, indirmeyi yeniden başlatın."));
        }
        let isolated = cdp(view, "Page.createIsolatedWorld", json!({"frameId":frame["id"],"worldName":"atolye-browser"}))?;
        let started = cdp(view, "Runtime.evaluate", json!({
            "expression":format!("(() => {{ const a=document.createElement('a'); a.href={target}; a.download=''; a.click(); }})()"),
            "contextId":isolated["executionContextId"],"returnByValue":true,"userGesture":true,
        }))?;
        if started["exceptionDetails"].is_object() { return Err(bad("İndirme başlatılamadı.")); }
        let deadline = Instant::now() + Duration::from_secs(105);
        while Instant::now() < deadline {
            match receiver.recv_timeout(Duration::from_millis(200)) {
                Ok(result) => return result,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err(bad("İndirme iptal edildi.")),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if let Some(redirect) = blocked_navigation(&policy.lock().unwrap()) { return redirect; }
        }
        Err(bad("İndirme zamanında tamamlanmadı."))
    });
    let mut state = policy.lock().unwrap();
    if state
        .download
        .as_ref()
        .is_some_and(|item| item.id == request_id)
    {
        state.download = None;
    }
    result
}

fn run(view: &Webview, policy: &Mutex<Policy>, event: &Value) -> Reply {
    let operation = field(event, "op");
    let current = view.url().map_err(native_error)?;
    if operation == "location" {
        return Ok(json!({"url":current.as_str()}));
    }
    {
        let mut policy = policy.lock().unwrap();
        policy.blocked = None;
        policy.allowed = event["origins"].as_array().map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        });
    }
    match operation {
        "manual" => Ok(Value::Null),
        "back" | "forward" | "reload" => history(view, operation),
        "navigate" => {
            let desired = field(event, "url").parse::<Url>().map_err(native_error)?;
            if !navigate_allowed(&mut policy.lock().unwrap(), &desired) {
                return Err(bad("Site adresi izinli değil."));
            }
            view.navigate(desired.clone()).map_err(native_error)?;
            wait_navigation(view, policy, &current, &desired)
        }
        _ => {
            if current.as_str() != field(event, "url")
                || !navigate_allowed(&mut policy.lock().unwrap(), &current)
            {
                return Err(bad("Sayfa değişti veya siteye izin gerekiyor."));
            }
            if operation == "download" {
                return download(view, policy, event);
            }
            let checked = evaluate(view, event)?;
            if operation == "screenshot" {
                return cdp(
                    view,
                    "Page.captureScreenshot",
                    json!({"format":"png","captureBeyondViewport":false}),
                );
            }
            if operation == "read" && event["format"] == "accessibility" {
                let tree = cdp(view, "Accessibility.getFullAXTree", json!({}))?;
                let nodes: Vec<_> = tree["nodes"].as_array().into_iter().flatten().filter(|node| node["ignored"] != true)
                    .take(350).map(|node| json!({
                        "id":node["nodeId"],"parent":node["parentId"],
                        "role":node["role"]["value"],
                        "name":node["name"]["value"].as_str().unwrap_or("").chars().take(320).collect::<String>(),
                    })).collect();
                return Ok(json!({"nodes":nodes}));
            }
            Ok(checked)
        }
    }
}

pub fn receive(app: &AppHandle, event: Value) {
    let operation = field(&event, "op");
    let id = field(&event, "requestId");
    let tab_id = field(&event, "tab");
    if matches!(operation, "open" | "layout" | "close") {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let tab_id = field(&event, "tab");
            let result = match field(&event, "op") {
                "open" => open(
                    &handle,
                    tab_id,
                    field(&event, "parent"),
                    field(&event, "chat"),
                ),
                "layout" => place(&handle, &event),
                _ => {
                    let item = handle.state::<Browser>().0.lock().unwrap().remove(tab_id);
                    if let Some(item) = item {
                        if item.fallback {
                            if let Some(window) = handle.get_webview_window(item.view.label()) {
                                let _ = window.destroy();
                            }
                        } else {
                            let _ = item.view.close();
                        }
                    }
                    Ok(Value::Null)
                }
            };
            send(&handle, field(&event, "requestId"), result);
        });
        return;
    }
    let state = app.state::<Browser>();
    let tabs = state.0.lock().unwrap();
    if operation == "cancel" {
        for item in tabs.values() {
            let mut policy = item.policy.lock().unwrap();
            if policy
                .download
                .as_ref()
                .is_some_and(|download| download.id == id)
            {
                policy.download = None;
            }
        }
        return;
    }
    if operation == "revoke" {
        for item in tabs.values() {
            if let Some(sites) = &mut item.policy.lock().unwrap().allowed {
                sites.remove(field(&event, "origin"));
            }
        }
        send(app, id, Ok(Value::Null));
        return;
    }
    let Some(item) = tabs.get(tab_id) else {
        send(app, id, Err(bad("Tarayıcı sekmesi kapalı.")));
        return;
    };
    let (view, policy, lock, handle) = (
        item.view.clone(),
        item.policy.clone(),
        item.lock.clone(),
        app.clone(),
    );
    std::thread::spawn(move || {
        let result = match lock.try_lock() {
            Ok(_guard) => run(&view, &policy, &event),
            Err(_) => Err(bad("Bu sekmede başka bir işlem sürüyor.")),
        };
        send(&handle, field(&event, "requestId"), result);
    });
}
