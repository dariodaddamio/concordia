use std::ffi::{c_void, OsStr};
use std::fs::File;
use std::io::{self, Read};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{
    SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::System::Pipes::{CreatePipe, PeekNamedPipe};
use windows_sys::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess,
    InitializeProcThreadAttributeList, ResumeThread, TerminateProcess, UpdateProcThreadAttribute,
    WaitForSingleObject, CREATE_SUSPENDED, EXTENDED_STARTUPINFO_PRESENT,
    LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
    STARTUPINFOEXW,
};

fn pipe(browser_reads: bool) -> io::Result<(File, OwnedHandle)> {
    let attributes = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: null_mut(),
        bInheritHandle: 1,
    };
    let (mut read, mut write) = (null_mut(), null_mut());
    unsafe {
        if CreatePipe(&mut read, &mut write, &attributes, 65536) == 0 {
            return Err(io::Error::last_os_error());
        }
        let read = OwnedHandle::from_raw_handle(read);
        let write = OwnedHandle::from_raw_handle(write);
        let (parent, browser) = if browser_reads {
            (write, read)
        } else {
            (read, write)
        };
        if SetHandleInformation(parent.as_raw_handle(), HANDLE_FLAG_INHERIT, 0) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok((File::from(parent), browser))
    }
}

struct HandleList {
    words: Vec<usize>,
}

impl HandleList {
    fn new(handles: &[HANDLE]) -> io::Result<Self> {
        let mut bytes = 0;
        unsafe { InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut bytes) };
        let mut words = vec![0; bytes.div_ceil(size_of::<usize>())];
        unsafe {
            if InitializeProcThreadAttributeList(words.as_mut_ptr().cast(), 1, 0, &mut bytes) == 0 {
                return Err(io::Error::last_os_error());
            }
            let mut list = Self { words };
            if UpdateProcThreadAttribute(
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

impl Drop for HandleList {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.raw()) };
    }
}

pub(super) struct BrowserPipe {
    pub(super) input: File,
    output: File,
    process: OwnedHandle,
    job: Option<crate::process_lifetime::ProcessTree>,
}

impl BrowserPipe {
    pub(super) fn start(exe: &Path, profile: &Path) -> Result<Self, String> {
        let (input, browser_read) = pipe(true).map_err(|e| e.to_string())?;
        let (output, browser_write) = pipe(false).map_err(|e| e.to_string())?;
        let handles = [browser_read.as_raw_handle(), browser_write.as_raw_handle()];
        let mut list = HandleList::new(&handles).map_err(|e| e.to_string())?;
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
            let mut pipe = Self {
                input,
                output,
                process: process_handle,
                job: None,
            };
            pipe.job = Some(crate::process_lifetime::own_windows_process(&pipe.process)?);
            if ResumeThread(thread.as_raw_handle()) == u32::MAX {
                return Err(io::Error::last_os_error().to_string());
            }
            Ok(pipe)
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
        if self.job.take().is_none() {
            unsafe { TerminateProcess(self.process.as_raw_handle(), 1) };
        }
        unsafe { WaitForSingleObject(self.process.as_raw_handle(), 1500) };
    }
}

pub(super) fn installed_browser() -> Option<PathBuf> {
    let executable = |path: &Path| {
        path.is_absolute()
            && path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            && path.is_file()
    };
    if let Some(path) = std::env::var_os("CONCORDIA_BROWSER_BIN") {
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
