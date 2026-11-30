mod demo_gifs;
mod icon;
mod module_cycles;

use anyhow::{bail, Result};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const USAGE: &str = "usage: cargo xtask <command>

commands:
  module-cycles [SOURCE_ROOT BASELINE]  fail on static ownership cycle edges missing from the baseline
  render-icon                           export concordia.png and concordia.ico from the portrait master
  render-demo-gifs                      render docs/media GIFs from target/gif-frames (run write_gif_frames first)";

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("xtask lives in crates/xtask")
        .to_path_buf()
}

fn run(args: &[String]) -> Result<bool> {
    let root = workspace_root();
    match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["module-cycles"] => {
            let baseline = root.join("scripts/module-cycles-allowlist.txt");
            let core = module_cycles::check(&root.join("crates/concordia-core/src"), &baseline)?;
            let frontend = module_cycles::check(&root.join("crates/concordia/src"), &baseline)?;
            Ok(core && frontend)
        }
        ["module-cycles", source_root, baseline] => {
            module_cycles::check(Path::new(source_root), Path::new(baseline))
        }
        ["render-icon"] => icon::render(&root.join("crates/concordia/assets")).map(|()| true),
        ["render-demo-gifs"] => demo_gifs::render(&root).map(|()| true),
        _ => bail!("{USAGE}"),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("{error:#}");
            ExitCode::FAILURE
        }
    }
}
