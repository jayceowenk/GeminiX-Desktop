fn main() {
    // Recent MinGW compilers append an extra manifest after Tauri's resources.
    if std::env::var("TARGET").is_ok_and(|t| t.ends_with("windows-gnu")) {
        if let Ok(output) = std::process::Command::new("gcc").arg("-dumpspecs").output() {
            let specs = String::from_utf8_lossy(&output.stdout);
            let default_manifest = "%{!shared:%:if-exists(default-manifest.o%s)}";
            if let Some(line) = specs
                .lines()
                .skip_while(|line| *line != "*endfile:")
                .nth(1)
                .filter(|s| s.contains(default_manifest))
            {
                let path = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap())
                    .join("tauri.specs");
                std::fs::write(
                    &path,
                    format!("*endfile:\n{}\n\n", line.replace(default_manifest, "")),
                )
                .unwrap();
                println!("cargo:rustc-link-arg=-specs={}", path.display());
            }
        }
    }
    tauri_build::build()
}
