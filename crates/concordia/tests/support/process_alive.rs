#[cfg(windows)]
pub fn process_alive(pid: u32) -> bool {
    use std::io;
    use windows_sys::Win32::Foundation::{
        CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    let process = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    if process.is_null() {
        let error = io::Error::last_os_error();
        if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
            return false;
        }
        panic!("could not open process {pid}: {error}");
    }
    let wait = unsafe { WaitForSingleObject(process, 0) };
    let error = io::Error::last_os_error();
    unsafe { CloseHandle(process) };
    match wait {
        WAIT_TIMEOUT => true,
        WAIT_OBJECT_0 => false,
        _ => panic!("could not check process {pid}: {error}"),
    }
}

#[cfg(not(windows))]
pub fn process_alive(pid: u32) -> bool {
    let output = concordia::process_ui::command("ps")
        .args(["-p", &pid.to_string(), "-o", "stat="])
        .output()
        .expect("check process status with ps");
    if output.status.success() {
        return String::from_utf8_lossy(&output.stdout)
            .lines()
            .any(|line| !line.trim().is_empty() && !line.trim_start().starts_with('Z'));
    }
    assert!(
        output.status.code() == Some(1) && output.stderr.is_empty(),
        "could not check process {pid}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    false
}
