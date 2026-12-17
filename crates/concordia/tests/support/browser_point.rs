use super::*;
use std::thread;
use std::{cell::Cell, sync::mpsc};
use windows_sys::Win32::Foundation::{POINT, RECT};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, VK_MENU, VK_RETURN,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowRect, IsWindow, SetCursorPos, SetForegroundWindow,
};

pub(super) const ODD_SELECTOR: &str = r#"#save\"\[ż\]"#;

pub(super) struct Fixture {
    address: std::net::SocketAddr,
    marker: String,
    stop: mpsc::Sender<()>,
}

impl Fixture {
    pub(super) fn start() -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let marker = format!("Pointing fixture {}", uuid::Uuid::new_v4());
        let title = marker.clone();
        let (stop, done) = mpsc::channel();
        thread::spawn(move || {
            for client in listener.incoming() {
                if done.try_recv().is_ok() {
                    break;
                }
                let Ok(mut client) = client else { break };
                client
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                client
                    .set_write_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut request = String::new();
                if BufReader::new(&client).read_line(&mut request).is_err() {
                    continue;
                }
                let path = request.split_whitespace().nth(1).unwrap_or("/");
                let elements = match path {
                    "/element" => {
                        r#"<button id='save"[ż]' autofocus>Save [Ŋaïve long fixture name, part two]</button><a href="/empty">Other target</a>"#
                    }
                    "/fixed" => "<main><button>Fixed button without an ID</button></main>",
                    _ => "",
                };
                let body = format!(
                    r#"<!doctype html><html lang="en"><title>Waiting for picker</title>
                    <style>
                        html {{background:#fff}}
                        body.fixed {{height:2800px;background:#af522f}}
                        button {{box-sizing:border-box;position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:240px;height:144px;background:#294b78;color:#fff;border:0}}
                    </style>
                    <body class="{class}">{elements}
                    <script>
                        if (location.pathname === "/fixed") scrollTo(0, 900);
                        new MutationObserver((_, observer) => {{
                            if (![...document.documentElement.children].some(node => node.tagName === "DIV")) return;
                            observer.disconnect();
                            if (location.pathname === "/redirect") {{
                                setTimeout(() => location.replace("/fixed"), 250);
                            }} else {{
                                if (location.pathname === "/fixed" && !scrollY) return;
                                document.title = {title} + location.pathname;
                            }}
                        }}).observe(document.documentElement, {{childList:true}});
                    </script>"#,
                    class = if path == "/fixed" { "fixed" } else { "" },
                    title = serde_json::to_string(&title).unwrap(),
                );
                let _ = write!(
                    client,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body,
                );
            }
        });
        Self {
            address,
            marker,
            stop,
        }
    }

    pub(super) fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.address)
    }

    pub(super) fn open(&self, session: &mut Session, path: &str) -> HWND {
        session.submit(&format!("/point {}", self.url(path)));
        self.ready(session, path)
    }

    pub(super) fn ready(&self, session: &Session, path: &str) -> HWND {
        let found = Cell::new(std::ptr::null_mut());
        session.until_with_timeout("browser picker ready", Duration::from_secs(24), |_| {
            let mut window: (String, HWND) =
                (format!("{}{path}", self.marker), std::ptr::null_mut());
            unsafe {
                EnumWindows(
                    Some(find_fixture),
                    (&mut window as *mut (String, HWND)) as LPARAM,
                )
            };
            found.set(window.1);
            !window.1.is_null()
        });
        found.get()
    }

    pub(super) fn input(&self, hwnd: HWND, path: &str, action: &str) {
        if let Some(driver) = std::env::var_os("CONCORDIA_POINT_TEST_INPUT") {
            assert!(Command::new(driver)
                .args([action, &self.url(path)])
                .status()
                .unwrap()
                .success());
            return;
        }
        unsafe {
            SetForegroundWindow(hwnd);
            let deadline = Instant::now() + Duration::from_secs(2);
            while GetForegroundWindow() != hwnd {
                assert!(
                    Instant::now() < deadline,
                    "Fixture browser must be foreground"
                );
                thread::sleep(Duration::from_millis(20));
            }
            if action == "--click" {
                let mut window = RECT::default();
                assert_ne!(GetWindowRect(hwnd, &mut window), 0);
                let position = POINT {
                    x: (window.left + window.right) / 2,
                    y: (window.top + window.bottom) / 2 + 40,
                };
                assert_ne!(SetCursorPos(position.x, position.y), 0);
                let input = [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP].map(|flags| INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: flags,
                            ..Default::default()
                        },
                    },
                });
                assert_eq!(SendInput(2, input.as_ptr(), size_of::<INPUT>() as i32), 2);
                return;
            }
            let keys = match action {
                "--escape" => vec![(VK_ESCAPE, 0), (VK_ESCAPE, KEYEVENTF_KEYUP)],
                "--pick" => vec![
                    (VK_MENU, 0),
                    (VK_RETURN, 0),
                    (VK_RETURN, KEYEVENTF_KEYUP),
                    (VK_MENU, KEYEVENTF_KEYUP),
                ],
                _ => panic!("Unknown fixture input: {action}"),
            };
            let input: Vec<_> = keys
                .into_iter()
                .map(|(key, flags)| INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: key,
                            dwFlags: flags,
                            ..Default::default()
                        },
                    },
                })
                .collect();
            assert_eq!(
                SendInput(
                    input.len() as u32,
                    input.as_ptr(),
                    size_of::<INPUT>() as i32
                ),
                input.len() as u32
            );
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        let _ = TcpStream::connect(self.address);
    }
}

unsafe extern "system" fn find_fixture(hwnd: HWND, data: LPARAM) -> i32 {
    let (title, result) = &mut *(data as *mut (String, HWND));
    let mut name = [0u16; 512];
    let len = GetWindowTextW(hwnd, name.as_mut_ptr(), name.len() as i32);
    if String::from_utf16_lossy(&name[..len as usize]).contains(title.as_str()) {
        *result = hwnd;
        return 0;
    }
    1
}

pub(super) fn closed(hwnd: HWND) -> bool {
    unsafe { IsWindow(hwnd) == 0 }
}

pub(super) fn crop(root: &Path) -> PathBuf {
    let file = std::fs::read_dir(root.join("attachments"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let pixels = image::open(&file).unwrap().to_rgb8();
    assert!(
        pixels.width().abs_diff(240) <= 1 && pixels.height().abs_diff(144) <= 1,
        "{:?}",
        pixels.dimensions()
    );
    assert_eq!(pixels.get_pixel(10, 10).0, [41, 75, 120]);
    file
}
