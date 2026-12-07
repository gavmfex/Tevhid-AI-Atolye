// Open web links outside the service's process job and outside the app webview.
// Pass the URL directly to the OS; never interpolate it into a shell command.
fn is_web_url(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "https" | "http") && url.host_str().is_some()
}

pub fn open_popup(url: tauri::Url) -> tauri::webview::NewWindowResponse<tauri::Wry> {
    if is_web_url(&url) {
        std::thread::spawn(move || {
            if let Err(error) = open_browser(&url) {
                rfd::MessageDialog::new()
                    .set_title("Tarayıcı açılamadı")
                    .set_description(format!("{error}\nWindows Ayarları'ndan varsayılan tarayıcıyı kontrol edin."))
                    .set_level(rfd::MessageLevel::Error)
                    .show();
            }
        });
    }
    tauri::webview::NewWindowResponse::Deny
}

#[cfg(windows)]
fn open_browser(url: &tauri::Url) -> Result<(), String> {
    use windows_sys::Win32::{System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED}, UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};
    if !is_web_url(url) { return Err("Only HTTP and HTTPS browser links are supported.".into()); }
    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let target: Vec<u16> = url.as_str().encode_utf16().chain(Some(0)).collect();
    unsafe {
        let initialized = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let result = ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) as isize;
        if initialized >= 0 { CoUninitialize(); }
        if result > 32 { Ok(()) } else { Err(format!("Windows bu bağlantıyı açamadı (kod {result}).")) }
    }
}

#[cfg(target_os = "macos")]
fn open_browser(url: &tauri::Url) -> Result<(), String> {
    if !is_web_url(url) { return Err("Only HTTP and HTTPS browser links are supported.".into()); }
    let status = std::process::Command::new("/usr/bin/open").arg(url.as_str()).status().map_err(|error| error.to_string())?;
    if status.success() { Ok(()) } else { Err(format!("Tarayıcı bu bağlantıyı açamadı ({status}).")) }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn open_browser(_url: &tauri::Url) -> Result<(), String> {
    Err("Opening browser links is currently supported on Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_web_links_without_rewriting_query_or_fragment() {
        for text in ["https://example.com/page?x=1&y=two#part", "http://localhost:3000/docs", "https://example.org/reference?source=docs"] {
            let url = tauri::Url::parse(text).unwrap();
            assert!(is_web_url(&url));
            assert_eq!(url.as_str(), text);
        }
        for text in ["javascript:alert(1)", "file:///C:/Windows/notepad.exe", "data:text/html,test", "mailto:test@example.com", "ms-settings:defaultapps"] {
            assert!(!is_web_url(&tauri::Url::parse(text).unwrap()));
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Opens one local verification page in the Windows default browser"]
    fn default_browser_reaches_local_page() {
        use std::{io::{Read, Write}, net::TcpListener, time::{Duration, Instant}};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = tauri::Url::parse(&format!("http://{}/atolye-browser-check?from=chat&check=links", listener.local_addr().unwrap())).unwrap();
        open_browser(&url).unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            if let Ok((mut stream, _)) = listener.accept() {
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut request = [0; 4096];
                let count = stream.read(&mut request).unwrap();
                assert!(String::from_utf8_lossy(&request[..count]).contains("GET /atolye-browser-check?from=chat&check=links "));
                let body = "<!doctype html><html lang='en'><meta charset='utf-8'><title>Workshop browser check</title><body style='background:#101115;color:#eee;font:20px system-ui;padding:48px'><h1>Browser links work.</h1><p>the Workshop opened your default browser. You can close this test tab.</p></body></html>";
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
                break;
            }
            assert!(Instant::now() < deadline, "Default browser did not reach the local verification page");
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
