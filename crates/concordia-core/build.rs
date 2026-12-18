use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn build_revision(manifest: &Path) -> String {
    let git = |args: &[&str]| {
        Command::new("git")
            .arg("--no-optional-locks")
            .arg("-C")
            .arg(manifest)
            .args(args)
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
    };
    let git_path = |name: &str| {
        git(&["rev-parse", "--path-format=absolute", "--git-path", name]).map(PathBuf::from)
    };
    if let Some(head) = git_path("HEAD").filter(|path| path.is_file()) {
        println!("cargo:rerun-if-changed={}", head.display());
        if let Some(branch) = fs::read_to_string(&head)
            .ok()
            .and_then(|contents| contents.trim().strip_prefix("ref: ").map(str::to_owned))
            .filter(|reference| reference.starts_with("refs/heads/"))
            .and_then(|reference| git_path(&reference))
        {
            if branch.is_file() {
                println!("cargo:rerun-if-changed={}", branch.display());
            } else {
                // A packed or unborn branch gets a loose ref when it next advances.
                if let Some(heads) = git_path("refs/heads").filter(|path| path.is_dir()) {
                    println!("cargo:rerun-if-changed={}", heads.display());
                }
                if let Some(packed) = git_path("packed-refs").filter(|path| path.is_file()) {
                    println!("cargo:rerun-if-changed={}", packed.display());
                }
            }
        }
    }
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
}
