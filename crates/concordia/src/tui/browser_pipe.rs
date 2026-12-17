use std::ffi::{c_void, OsStr};
use std::fs::File;
use std::io::{self, Read};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{
    DuplicateHandle, DUPLICATE_SAME_ACCESS, HANDLE, HWND, LPARAM, WAIT_OBJECT_0,
};
use windows_sys::Win32::System::Pipes::{CreatePipe, PeekNamedPipe};
use windows_sys::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetCurrentProcess, GetExitCodeProcess,
    InitializeProcThreadAttributeList, ResumeThread, TerminateProcess, UpdateProcThreadAttribute,
    WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED, EXTENDED_STARTUPINFO_PRESENT,
    LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
    PROC_THREAD_ATTRIBUTE_PARENT_PROCESS, STARTUPINFOEXW, STARTUPINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, EnumWindows, FlashWindowEx, GetClassNameW, GetForegroundWindow,
    GetWindowThreadProcessId, IsWindowVisible, SetForegroundWindow, FLASHWINFO, FLASHW_TRAY,
};

fn pipe(browser_reads: bool) -> io::Result<(File, OwnedHandle)> {
    let (mut read, mut write) = (null_mut(), null_mut());
    unsafe {
        if CreatePipe(&mut read, &mut write, null(), 65536) == 0 {
            return Err(io::Error::last_os_error());
        }
        let read = OwnedHandle::from_raw_handle(read);
        let write = OwnedHandle::from_raw_handle(write);
        let (parent, browser) = if browser_reads {
            (write, read)
        } else {
            (read, write)
        };
        Ok((File::from(parent), browser))
    }
}

struct ProcessAttributes {
    words: Vec<usize>,
}

impl ProcessAttributes {
    fn new(parent: &HANDLE, handles: &[HANDLE]) -> io::Result<Self> {
        let mut bytes = 0;
        unsafe { InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut bytes) };
        if bytes == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut words = vec![0; bytes.div_ceil(size_of::<usize>())];
        unsafe {
            if InitializeProcThreadAttributeList(words.as_mut_ptr().cast(), 2, 0, &mut bytes) == 0 {
                return Err(io::Error::last_os_error());
            }
            let mut list = Self { words };
            if UpdateProcThreadAttribute(
                list.raw(),
                0,
                PROC_THREAD_ATTRIBUTE_PARENT_PROCESS as usize,
                (parent as *const HANDLE).cast(),
                size_of::<HANDLE>(),
                null_mut(),
                null_mut(),
            ) == 0
                || UpdateProcThreadAttribute(
                    list.raw(),
                    0,
                    PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                    handles.as_ptr().cast::<c_void>(),
                    size_of_val(handles),
                    null_mut(),
                    null_mut(),
                ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(list)
        }
    }

    fn raw(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        self.words.as_mut_ptr().cast()
    }
}

impl Drop for ProcessAttributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.raw()) };
    }
}

struct PipeParent(OwnedHandle);

impl PipeParent {
    fn start() -> io::Result<Self> {
        let exe: Vec<_> = std::env::current_exe()?
            .as_os_str()
            .encode_wide()
            .chain([0])
            .collect();
        let startup = STARTUPINFOW {
            cb: size_of::<STARTUPINFOW>() as u32,
            ..Default::default()
        };
        let mut process = PROCESS_INFORMATION::default();
        unsafe {
            if CreateProcessW(
                exe.as_ptr(),
                null_mut(),
                null(),
                null(),
                0,
                CREATE_NO_WINDOW | CREATE_SUSPENDED,
                null(),
                null(),
                &startup,
                &mut process,
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            drop(OwnedHandle::from_raw_handle(process.hThread));
            Ok(Self(OwnedHandle::from_raw_handle(process.hProcess)))
        }
    }

    fn inherit(&self, handle: OwnedHandle) -> io::Result<HANDLE> {
        let mut duplicate = null_mut();
        if unsafe {
            DuplicateHandle(
                GetCurrentProcess(),
                handle.as_raw_handle(),
                self.0.as_raw_handle(),
                &mut duplicate,
                0,
                1,
                DUPLICATE_SAME_ACCESS,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(duplicate)
    }
}

impl Drop for PipeParent {
    fn drop(&mut self) {
        unsafe { TerminateProcess(self.0.as_raw_handle(), 0) };
    }
}

pub(super) struct BrowserPipe {
    pub(super) input: File,
    output: File,
    process: OwnedHandle,
    pid: u32,
    job: Option<crate::process_lifetime::ProcessTree>,
}

impl BrowserPipe {
    pub(super) fn start(exe: &Path, profile: &Path) -> Result<Self, String> {
        let (input, browser_read) = pipe(true).map_err(|e| e.to_string())?;
        let (output, browser_write) = pipe(false).map_err(|e| e.to_string())?;
        // Only the suspended parent holds inheritable handles, so other Concordia launches cannot inherit them.
        let parent = PipeParent::start().map_err(|e| e.to_string())?;
        let job = crate::process_lifetime::own_windows_process(&parent.0)?;
        let parent_handle = parent.0.as_raw_handle();
        let handles = [
            parent.inherit(browser_read).map_err(|e| e.to_string())?,
            parent.inherit(browser_write).map_err(|e| e.to_string())?,
        ];
        let mut list =
            ProcessAttributes::new(&parent_handle, &handles).map_err(|e| e.to_string())?;
        let mut startup = STARTUPINFOEXW::default();
        startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        startup.lpAttributeList = list.raw();
        let mut process = PROCESS_INFORMATION::default();
        let exe_wide: Vec<_> = exe.as_os_str().encode_wide().chain([0]).collect();
        let mut args: Vec<_> = OsStr::new("\"").encode_wide()
            .chain(exe.as_os_str().encode_wide())
            .chain(OsStr::new("\" \"--user-data-dir=").encode_wide())
            .chain(profile.as_os_str().encode_wide())
            .chain(OsStr::new(&format!(
                "\" --remote-debugging-pipe --remote-debugging-io-pipes={},{} --no-first-run --no-default-browser-check --disable-sync --disable-background-networking about:blank",
                handles[0] as usize, handles[1] as usize
            )).encode_wide()).chain([0]).collect();
        unsafe {
            if CreateProcessW(
                exe_wide.as_ptr(),
                args.as_mut_ptr(),
                null(),
                null(),
                1,
                CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT,
                null(),
                null(),
                &startup.StartupInfo,
                &mut process,
            ) == 0
            {
                return Err(io::Error::last_os_error().to_string());
            }
            let process_handle = OwnedHandle::from_raw_handle(process.hProcess);
            let thread = OwnedHandle::from_raw_handle(process.hThread);
            let pipe = Self {
                input,
                output,
                process: process_handle,
                pid: process.dwProcessId,
                job: Some(job),
            };
            drop(list);
            drop(parent);
            AllowSetForegroundWindow(pipe.pid);
            if ResumeThread(thread.as_raw_handle()) == u32::MAX {
                return Err(io::Error::last_os_error().to_string());
            }
            Ok(pipe)
        }
    }

    pub(super) fn request_attention(&self) {
        let mut window: (u32, HWND) = (self.pid, null_mut());
        unsafe {
            EnumWindows(
                Some(find_browser_window),
                (&mut window as *mut (u32, HWND)) as LPARAM,
            );
            let hwnd = window.1;
            if !hwnd.is_null() && GetForegroundWindow() != hwnd && SetForegroundWindow(hwnd) == 0 {
                FlashWindowEx(&FLASHWINFO {
                    cbSize: size_of::<FLASHWINFO>() as u32,
                    hwnd,
                    dwFlags: FLASHW_TRAY,
                    uCount: 3,
                    dwTimeout: 0,
                });
            }
        }
    }

    pub(super) fn read_available(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let mut available = 0;
        if unsafe {
            PeekNamedPipe(
                self.output.as_raw_handle(),
                null_mut(),
                0,
                null_mut(),
                &mut available,
                null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let count = buffer.len().min(available as usize);
        if count == 0 {
            if unsafe { WaitForSingleObject(self.process.as_raw_handle(), 0) } == WAIT_OBJECT_0 {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            return Ok(0);
        }
        match self.output.read(&mut buffer[..count])? {
            0 => Err(io::ErrorKind::UnexpectedEof.into()),
            count => Ok(count),
        }
    }

    pub(super) fn failure_exit_code(&self) -> Option<u32> {
        let handle = self.process.as_raw_handle();
        if unsafe { WaitForSingleObject(handle, 150) } != WAIT_OBJECT_0 {
            return None;
        }
        let mut code = 0;
        (unsafe { GetExitCodeProcess(handle, &mut code) } != 0 && code != 0).then_some(code)
    }
}

impl Drop for BrowserPipe {
    fn drop(&mut self) {
        drop(self.job.take());
        unsafe { WaitForSingleObject(self.process.as_raw_handle(), 1500) };
    }
}

unsafe extern "system" fn find_browser_window(hwnd: HWND, data: LPARAM) -> i32 {
    let (pid, result) = &mut *(data as *mut (u32, HWND));
    let mut owner = 0;
    GetWindowThreadProcessId(hwnd, &mut owner);
    if *pid == owner && IsWindowVisible(hwnd) != 0 {
        let mut class = [0u16; 32];
        let len = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if class[..len as usize]
            .iter()
            .copied()
            .eq("Chrome_WidgetWin_1".encode_utf16())
        {
            *result = hwnd;
            return 0;
        }
    }
    1
}

pub(super) fn installed_browser() -> Option<PathBuf> {
    let executable = |path: &Path| {
        path.is_absolute()
            && path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            && path.is_file()
    };
    if let Some(path) = std::env::var_os("CONCORDIA_BROWSER_BIN").filter(|path| !path.is_empty()) {
        let path = PathBuf::from(path);
        return executable(&path).then_some(path);
    }
    ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .flat_map(|root| {
            let root = PathBuf::from(root);
            [
                root.join("Microsoft/Edge/Application/msedge.exe"),
                root.join("Google/Chrome/Application/chrome.exe"),
            ]
        })
        .find(|path| executable(path))
}
