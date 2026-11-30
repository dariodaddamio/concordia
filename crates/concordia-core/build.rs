use std::{env, path::Path, process::Command};

fn build_revision(manifest: &Path) -> String {
    let git = |args: &[&str]| {
        Command::new("git")
            .arg("-C")
            .arg(manifest)
            .args(args)
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
    };
    let Some(commit) = git(&["rev-parse", "--short", "HEAD"]).filter(|c| !c.is_empty()) else {
        return String::new();
    };
    let dirty = git(&["status", "--porcelain", "--untracked-files=no"])
        .is_some_and(|status| !status.is_empty());
    if !dirty {
        return commit;
    }
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default();
    format!(
        "{commit}+{:02}{:02}",
        (seconds / 3600) % 24,
        (seconds / 60) % 60
    )
}

fn main() {
    let manifest = env::var_os("CARGO_MANIFEST_DIR").unwrap();
    println!(
        "cargo:rustc-env=CONCORDIA_BUILD_REV={}",
        build_revision(Path::new(&manifest))
    );
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=../../.git/HEAD");
    println!("cargo:rerun-if-changed=../../.git/index");
}
