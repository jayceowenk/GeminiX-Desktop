#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod db;
mod mcp;
mod project;
mod tools;
use anyhow::{bail, ensure, Context, Result};
use db::Store;
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::Instant,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn credential(name: &str) -> Result<keyring::Entry> {
    Ok(keyring::Entry::new("com.geminix.desktop", name)?)
}
fn shortcut(cfg: &Value) -> &str {
    cfg["shortcut"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("CommandOrControl+Shift+G")
}
fn bind(app: &AppHandle, cfg: &Value, old: &str) -> Result<()> {
    let next = shortcut(cfg);
    if next == old {
        return Ok(());
    }
    ensure!(
        next.contains('+'),
        "Include a modifier like Control or Command"
    );
    app.global_shortcut()
        .register(next)
        .context("Shortcut unavailable. Choose a different key combination in Settings.")?;
    if !old.is_empty() {
        let _ = app.global_shortcut().unregister(old);
    }
    Ok(())
}
struct App {
    shortcut_failed: Mutex<bool>,
    host: mcp::host::Host,
    db: Arc<Store>,
    cancel: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    bridge: Mutex<Option<mcp::Running>>,
}
fn main_only(window: &tauri::Window) -> Result<()> {
    ensure!(window.label() == "main");
    Ok(())
}
fn show(app: &AppHandle, name: &str) {
    if let Some(w) = app.get_webview_window(name) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
#[tauri::command]
fn submit(window: tauri::Window, app: AppHandle, text: String) -> Result<(), String> {
    if window.label() != "quick" {
        return Err("Denied".into());
    }
    let _ = window.hide();
    if !text.is_empty() {
        show(&app, "main");
        app.emit_to("main", "prompt", text)
            .map_err(|e| e.to_string())?
    }
    Ok(())
}
#[tauri::command]
fn cancel(window: tauri::Window, state: State<App>) {
    if main_only(&window).is_ok() {
        if let Some(tx) = state.cancel.lock().unwrap().take() {
            let _ = tx.send(());
        }
    }
}
#[tauri::command]
async fn execute(
    window: tauri::Window,
    state: State<'_, App>,
    action: Value,
    channel: tauri::ipc::Channel<String>,
) -> Result<String, String> {
    main_only(&window).map_err(|e| e.to_string())?;
    let start = Instant::now();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let t = s(&action, "tool");
    let shell = matches!(t, "shell" | "run_command" | "external");
    let read = matches!(t, "read_file" | "list_dir" | "glob_files" | "grep_search");
    let approved = (read && state.db.get("settings")["autoRead"] == true)
        || action["reviewed"] == true
        || tools::ask(&action);
    let result = if approved {
        if shell {
            *state.cancel.lock().unwrap() = Some(tx)
        }
        if t == "external" {
            state.host.execute(&state.db, &action, rx).await
        } else {
            tools::run(&state.db, &action, Some(channel), rx).await
        }
    } else {
        Err(anyhow::anyhow!("Cancelled"))
    };
    if shell {
        state.cancel.lock().unwrap().take();
    }
    state
        .db
        .log(
            &action,
            if !approved {
                "cancelled"
            } else if result.is_ok() {
                "approved"
            } else {
                "approved, failed"
            },
            start.elapsed().as_millis(),
        )
        .map_err(|e| e.to_string())?;
    result.map_err(|e| e.to_string())
}
#[tauri::command]
async fn control(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, App>,
    op: String,
    data: Value,
) -> Result<Value, String> {
    main_only(&window).map_err(|e| e.to_string())?;
    dispatch(app, &state, &op, data)
        .await
        .map_err(|e| e.to_string())
}

async fn dispatch(app: AppHandle, state: &App, op: &str, data: Value) -> Result<Value> {
    let db = &state.db;
    match op {
        "billing_offer_dismissed" => {
            if data == true {
                db.0.lock().unwrap().execute(
                    "INSERT OR REPLACE INTO state VALUES('billing_offer_2027_dismissed','true')",
                    [],
                )?;
            }
            return Ok(json!(db.get("billing_offer_2027_dismissed") == true));
        }
        "profiles" => return state.host.profiles(data).await,
        "threads" | "thread" | "save_thread" => return project::threads(db, op, &data),
        "memories" => {
            return project::memory(db, &json!({"root":data["root"],"tool":"list_memories"}))
        }
        "suggest" => {
            ensure!(db.get("settings")["memory"] == true);
            return project::memory(
                db,
                &json!({"root":data["root"],"query":data["query"],"tool":"search_memory","suggest":true}),
            );
        }
        "update" => {
            use tauri_plugin_updater::UpdaterExt;
            let Some(update) = app.updater()?.check().await? else {
                return Ok(json!("You have the latest version."));
            };
            if !tools::ask(&json!({"Install verified GeminiX update and restart":update.version})) {
                return Ok(json!("Update cancelled."));
            }
            update.download_and_install(|_, _| {}, || {}).await?;
            app.restart()
        }
        "load" => {
            let has_key = credential("gemini")
                .and_then(|e| Ok(e.get_password()?))
                .is_ok();
            return Ok(json!({
            "shortcutFailed":*state.shortcut_failed.lock().unwrap(),"active":db.get("active"),"locked":db.get("vault").is_object(),"settings":db.get("settings"),
            "books":db.get("books"),"runs":db.get("runs"),
            "roots":db.roots()?,"hasKey":has_key
            }));
        }
        "settings" | "history" | "runs" | "books" => {
            if op == "settings" {
                if data["mcp"] != true {
                    state.host.disconnect().await;
                }
                let current = db.get("settings");
                let mut failed = state.shortcut_failed.lock().unwrap();
                if data["shortcut"] != current["shortcut"]
                    || (*failed && data["shortcut"].is_string())
                {
                    bind(&app, &data, if *failed { "" } else { shortcut(&current) })?;
                    *failed = false;
                }
            }
            db.0.lock().unwrap().execute(
                "INSERT OR REPLACE INTO state VALUES(?,?)",
                [op, &data.to_string()],
            )?;
        }
        "active" | "vault" => {
            if op == "active" {
                ensure!(
                    data == ""
                        || db
                            .roots()?
                            .contains(&data.as_str().unwrap_or_default().to_owned()),
                    "Unapproved root"
                )
            } else if data.is_null() {
                return Ok(db.get("vault"));
            }
            db.0.lock().unwrap().execute(
                "INSERT OR REPLACE INTO state VALUES(?,?)",
                [op, &data.to_string()],
            )?;
        }
        "account_vault" => {
            let entry = credential("privacy-relay-account")?;
            if data.is_null() {
                return match entry.get_password() {
                    Ok(value) => Ok(serde_json::from_str(&value)?),
                    Err(keyring::Error::NoEntry) => Ok(Value::Null),
                    Err(error) => Err(error.into()),
                };
            }
            if data == false {
                match entry.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(error) => return Err(error.into()),
                }
            } else {
                let encoded = data.to_string();
                ensure!(
                    data.is_object() && encoded.len() < 2200,
                    "Invalid account credential"
                );
                entry.set_password(&encoded)?;
            }
        }
        "billing_open" => {
            let url = tauri::Url::parse(data.as_str().context("Missing Stripe URL")?)?;
            ensure!(
                url.scheme() == "https"
                    && url.username().is_empty()
                    && url.password().is_none()
                    && matches!(
                        url.host_str(),
                        Some("checkout.stripe.com" | "billing.stripe.com")
                    ),
                "Expected a Stripe payment or billing URL"
            );
            open::that(url.as_str())?;
        }
        "key" => {
            let e = credential("gemini")?;
            match data.as_str() {
                Some("") => e.delete_credential()?,
                Some(key) => e.set_password(key)?,
                None => return Ok(json!(e.get_password()?)),
            }
        }
        "add" => {
            let selected = if let Some(path) = rfd::FileDialog::new().pick_folder() {
                let path = dunce::canonicalize(path)?;
                ensure!(path.parent().is_some(), "Select a subfolder");
                db.0.lock().unwrap().execute(
                    "INSERT OR IGNORE INTO roots VALUES(?)",
                    [path.to_str().context("Invalid path")?],
                )?;
                Some(path)
            } else {
                None
            };
            return Ok(json!({"selected":selected,"roots":db.roots()?}));
        }
        "remove" => {
            db.0.lock().unwrap().execute(
                "DELETE FROM roots WHERE path=?",
                [data.as_str().unwrap_or_default()],
            )?;
            return Ok(json!(db.roots()?));
        }
        "preview" => {
            return Ok(serde_json::from_str(&tools::workspace::edit(
                db, &data, true,
            )?)?)
        }
        "audit" => return db.audit(),
        "decision" => db.log(
            &data,
            s(&data, "decision"),
            data["ms"].as_u64().unwrap_or_default().into(),
        )?,
        "start" | "stop" => {
            state.bridge.lock().unwrap().take();
            let _ = credential("bridge")?.delete_credential();
            let mut label = "GeminiX | Local";
            let mut result = Value::Null;
            if op == "start" {
                let (uri, task) = mcp::start(db.clone(), data).await?;
                *state.bridge.lock().unwrap() = Some(task);
                label = "GeminiX | Bridge online";
                result = json!(uri)
            }
            if let Some(tray) = app.tray_by_id("status") {
                tray.set_tooltip(Some(label))?
            }
            return Ok(result);
        }
        _ => bail!("Invalid operation"),
    }
    Ok(Value::Null)
}
fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        show(app, "quick")
                    }
                })
                .build(),
        )
        .setup(|app| {
            if app.config().plugins.0.contains_key("updater") {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Arc::new(Store::open(&dir.join("desktop.sqlite"))?);
            let failed = bind(app.handle(), &db.get("settings"), "").is_err();
            app.manage(App {
                shortcut_failed: Mutex::new(failed),
                host: mcp::host::Host::new(&dir),
                db,
                cancel: Mutex::new(None),
                bridge: Mutex::new(None),
            });
            tauri::tray::TrayIconBuilder::with_id("status")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("GeminiX | Local")
                .on_tray_icon_event(|tray, event| {
                    if matches!(event, tauri::tray::TrayIconEvent::Click { .. }) {
                        show(tray.app_handle(), "main")
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, e| {
            if w.label() == "quick" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = w.hide();
                }
            } else if let tauri::WindowEvent::Destroyed = e {
                w.app_handle().exit(0)
            }
        })
        .invoke_handler(tauri::generate_handler![control, execute, cancel, submit])
        .run(tauri::generate_context!())
        .expect("Desktop startup failed");
}
