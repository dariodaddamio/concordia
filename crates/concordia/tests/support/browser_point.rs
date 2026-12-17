use super::*;
use std::thread;
use std::{cell::Cell, sync::mpsc};
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE, POINT, RECT};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, VK_MENU, VK_RETURN, VK_SPACE, VK_TAB,
};
use windows_sys::Win32::UI::Input::Pointer::{
    InitializeTouchInjection, InjectTouchInput, POINTER_FLAG_DOWN, POINTER_FLAG_INCONTACT,
    POINTER_FLAG_INRANGE, POINTER_FLAG_UP, POINTER_FLAG_UPDATE, POINTER_TOUCH_INFO,
    TOUCH_FEEDBACK_NONE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsWindow,
    IsWindowVisible, SetCursorPos, SetForegroundWindow, SetWindowPos, PT_TOUCH, SWP_NOMOVE,
    SWP_NOZORDER,
};

pub(super) const ODD_SELECTOR: &str = r#"#save\"\[ż\]"#;

pub(super) struct Fixture {
    address: std::net::SocketAddr,
    marker: String,
    stop: mpsc::Sender<()>,
    slow_request: mpsc::Receiver<()>,
    respond: mpsc::Sender<()>,
}

impl Fixture {
    pub(super) fn start() -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let marker = format!("Pointing fixture {}", uuid::Uuid::new_v4());
        let title = marker.clone();
        let (stop, done) = mpsc::channel();
        let (slow_started, slow_request) = mpsc::channel();
        let (respond, response) = mpsc::channel();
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
                if BufReader::new(&client).read_line(&mut request).unwrap_or(0) == 0 {
                    continue;
                }
                let path = request.split_whitespace().nth(1).unwrap_or("/");
                if path == "/slow" {
                    let _ = slow_started.send(());
                    if response.recv_timeout(Duration::from_secs(15)).is_err() {
                        break;
                    }
                }
                let elements = match path {
                    "/element" => {
                        r#"<button id='save"[ż]' autofocus>Save [Ŋaïve long fixture name, part two]</button><a href="/empty">Other target</a>"#
                    }
                    "/deep" => r#"<main id="nearest"><span id="duplicate"></span></main>"#,
                    "/fixed" => "<main><button>Fixed button without an ID</button></main>",
                    "/many" => {
                        r#"<a id="corner" href="/unexpected" style="position:fixed;inset:0 auto auto 0">Top-left target</a><span id="targets"></span><button id="other" style="top:15%" autofocus>First target</button><button id="second" onclick="location.href='/unexpected'">Second [draft] `save` *Żółć* button</button>"#
                    }
                    "/zoom" => r#"<button id="zoom" autofocus>Zoomed button</button>"#,
                    "/slow" => r#"<button id="slow" autofocus>Loaded after a delay</button>"#,
                    "/repeat" => r#"<button id="repeat" autofocus>Loaded after a delay</button>"#,
                    "/large" => {
                        r#"<canvas></canvas><button id="large" autofocus>Large viewport, small selection</button>"#
                    }
                    _ => "",
                };
                let body = format!(
                    r#"<!doctype html><html lang="en"><title>Waiting for picker</title>
                    <style>
                        html {{background:#fff}}
                        canvas {{position:fixed;inset:0;width:100%;height:100%}}
                        body.fixed {{height:2800px;background:#af522f}}
                        button {{box-sizing:border-box;position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:240px;height:144px;background:#294b78;color:#fff;border:0}}
                    </style>
                    <body class="{class}">{elements}
                    <script>
                        if (location.pathname === "/fixed") scrollTo(0, 900);
                        if (location.pathname === "/deep") {{
                            let parent = document.querySelector("main");
                            for (let i = 0; i < 50; i++) {{
                                const child = document.createElement("div");
                                if (i === 49) child.id = "duplicate";
                                parent.append(child);
                                parent = child;
                            }}
                            const button = document.createElement("button");
                            button.id = "Grzegorz [Brzęczyszczykiewicz] `Szczebrzeszyńska` ".repeat(6);
                            button.textContent = button.id;
                            parent.append(button);
                            button.focus();
                        }}
                        const updateTitle = (pngBytes = 0) => {{
                            const v = visualViewport;
                            document.title = {title} + location.pathname + "|" +
                                [devicePixelRatio * v.scale, v.scale, v.offsetLeft, pngBytes].join("|") + "|";
                        }};
                        function resized() {{
                            const canvas = document.querySelector("canvas");
                            if (!canvas) return updateTitle();
                            const width = Math.floor(innerWidth * devicePixelRatio);
                            const height = Math.floor(innerHeight * devicePixelRatio);
                            if (width * height < 7_500_000) return updateTitle();
                            canvas.width = width;
                            canvas.height = height;
                            const ctx = canvas.getContext("2d", {{alpha:false}});
                            const pixels = ctx.createImageData(width, height);
                            const rgba = new Uint32Array(pixels.data.buffer);
                            let random = 123456789;
                            for (let i = 0; i < rgba.length; i++) {{
                                random ^= random << 13;
                                random ^= random >>> 17;
                                random ^= random << 5;
                                rgba[i] = random | 0xff000000;
                            }}
                            ctx.putImageData(pixels, 0, 0);
                            canvas.toBlob(blob => updateTitle(blob.size));
                        }}
                        new MutationObserver((_, observer) => {{
                            if (![...document.documentElement.children].some(node => node.tagName === "DIV")) return;
                            observer.disconnect();
                            if (location.pathname === "/redirect") {{
                                setTimeout(() => location.replace("/fixed"), 250);
                            }} else {{
                                if (location.pathname === "/fixed" && !scrollY) return;
                                resized();
                                visualViewport.addEventListener("resize", resized);
                                visualViewport.addEventListener("scroll", () => updateTitle());
                                if (location.pathname === "/element") {{
                                    document.querySelector("button").focus();
                                    window.dispatchEvent(new KeyboardEvent("keydown", {{key:"Enter", altKey:true}}));
                                }} else if (location.pathname === "/many") {{
                                    document.getElementById("other").focus();
                                }}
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
            slow_request,
            respond,
        }
    }

    pub(super) fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.address)
    }

    pub(super) fn open(&self, session: &mut Session, path: &str) -> HWND {
        self.submit(session, path);
        self.ready(session, path)
    }

    pub(super) fn submit(&self, session: &mut Session, path: &str) {
        let draft = concordia::attachments::Message::decode(&session.draft()).text;
        let command = format!("/point {}", self.url(path));
        let input = if draft.is_empty() {
            command
        } else {
            format!("\n{command}")
        };
        session.paste(&input);
        session.until("picker command in the composer", |s| {
            concordia::attachments::Message::decode(&s.draft()).text == format!("{draft}{input}")
        });
        session.enter();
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

    pub(super) fn slow_window(&self, session: &Session) -> HWND {
        let found = Cell::new(std::ptr::null_mut());
        let request_started = Cell::new(false);
        session.until_with_timeout(
            "browser waiting for HTTP headers",
            Duration::from_secs(10),
            |s| {
                let screen = s.screen();
                assert!(!screen.contains("Browser selection failed"), "{screen}");
                if request_started.get() || self.slow_request.try_recv().is_ok() {
                    request_started.set(true);
                    let mut windows = (browser_children(s.child.id()), Vec::<HWND>::new());
                    unsafe {
                        EnumWindows(
                            Some(find_browser_child),
                            (&mut windows as *mut (Vec<u32>, Vec<HWND>)) as LPARAM,
                        );
                    }
                    if let [hwnd] = windows.1.as_slice() {
                        found.set(*hwnd);
                    }
                }
                !found.get().is_null()
            },
        );
        found.get()
    }

    pub(super) fn finish_response(&self) {
        self.respond.send(()).unwrap();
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
            if action == "--large" {
                resize_for_large_capture(hwnd);
                return;
            }
            if action == "--pinch" {
                pinch(hwnd);
                return;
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
                "--tab" => vec![(VK_TAB, 0), (VK_TAB, KEYEVENTF_KEYUP)],
                "--enter" => vec![(VK_RETURN, 0), (VK_RETURN, KEYEVENTF_KEYUP)],
                "--space" => vec![(VK_SPACE, 0), (VK_SPACE, KEYEVENTF_KEYUP)],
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

fn browser_children(parent: u32) -> Vec<u32> {
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut entries = Vec::new();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        assert_ne!(snapshot, INVALID_HANDLE_VALUE);
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                entries.push((entry.th32ParentProcessID, entry.th32ProcessID));
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
    }
    let mut descendants = vec![parent];
    let mut index = 0;
    while let Some(&pid) = descendants.get(index) {
        descendants.extend(
            entries
                .extract_if(.., |(owner, _)| *owner == pid)
                .map(|(_, child)| child),
        );
        index += 1;
    }
    descendants
}

unsafe extern "system" fn find_browser_child(hwnd: HWND, data: LPARAM) -> i32 {
    let (children, found) = &mut *(data as *mut (Vec<u32>, Vec<HWND>));
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if children.contains(&pid) && IsWindowVisible(hwnd) != 0 {
        let mut class = [0u16; 64];
        let len = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if String::from_utf16_lossy(&class[..len as usize]) == "Chrome_WidgetWin_1" {
            found.push(hwnd);
        }
    }
    1
}

fn title(hwnd: HWND) -> String {
    let mut name = [0u16; 512];
    let len = unsafe { GetWindowTextW(hwnd, name.as_mut_ptr(), name.len() as i32) };
    String::from_utf16_lossy(&name[..len as usize])
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        let _ = self.respond.send(());
        let _ = TcpStream::connect(self.address);
    }
}

unsafe extern "system" fn find_fixture(hwnd: HWND, data: LPARAM) -> i32 {
    let (title, result) = &mut *(data as *mut (String, HWND));
    if self::title(hwnd).contains(title.as_str()) {
        *result = hwnd;
        return 0;
    }
    1
}

pub(super) fn closed(hwnd: HWND) -> bool {
    unsafe { IsWindow(hwnd) == 0 }
}

pub(super) fn foreground(hwnd: HWND) -> bool {
    unsafe { GetForegroundWindow() == hwnd }
}

pub(super) fn metrics(hwnd: HWND) -> [f64; 4] {
    let name = title(hwnd);
    let mut fields = name.split('|').skip(1);
    std::array::from_fn(|_| fields.next().unwrap().parse().unwrap())
}

fn resize_for_large_capture(hwnd: HWND) {
    assert_ne!(
        unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                3980,
                2300,
                SWP_NOMOVE | SWP_NOZORDER,
            )
        },
        0
    );
}

fn pinch(hwnd: HWND) {
    let mut rect = RECT::default();
    unsafe {
        SetForegroundWindow(hwnd);
        assert_ne!(GetWindowRect(hwnd, &mut rect), 0);
        assert_ne!(InitializeTouchInjection(2, TOUCH_FEEDBACK_NONE), 0);
        let x = (rect.left + rect.right) / 2;
        let y = (rect.top + rect.bottom) / 2 + 40;
        let frame = |distance: i32, flags| {
            let contacts = [-distance, distance].map(|offset| {
                let mut contact = POINTER_TOUCH_INFO::default();
                let pointer = &mut contact.pointerInfo;
                pointer.pointerType = PT_TOUCH;
                pointer.pointerId = if offset < 0 { 1 } else { 2 };
                pointer.pointerFlags = flags;
                pointer.ptPixelLocation = POINT { x: x + offset, y };
                contact
            });
            assert_ne!(
                InjectTouchInput(2, contacts.as_ptr()),
                0,
                "{}",
                std::io::Error::last_os_error()
            );
            thread::sleep(Duration::from_millis(16));
        };
        let contact = POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT;
        frame(50, contact | POINTER_FLAG_DOWN);
        for distance in (55..=100).step_by(5) {
            frame(distance, contact | POINTER_FLAG_UPDATE);
        }
        frame(100, POINTER_FLAG_UP);
    }
}

pub(super) fn crop(session: &Session, ratio: f64) -> PathBuf {
    let draft = concordia::attachments::Message::decode(&session.draft());
    let [concordia::attachments::Attachment::Image(image)] = draft.attachments.as_slice() else {
        panic!(
            "Expected a single screenshot in the draft: {:?}",
            draft.attachments
        );
    };
    assert!(image.bytes <= concordia::attachments::MAX_BYTES);
    let file = image.path.clone();
    let pixels = image::open(&file).unwrap().to_rgb8();
    assert!(
        pixels.width().abs_diff((240.0 * ratio).round() as u32) <= 2
            && pixels.height().abs_diff((144.0 * ratio).round() as u32) <= 2,
        "crop size at {ratio} pixels per CSS pixel: {:?}",
        pixels.dimensions()
    );
    assert_eq!(pixels.get_pixel(10, 10).0, [41, 75, 120]);
    file
}
