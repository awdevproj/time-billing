#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};
use std::sync::Mutex;
use tauri::Manager;

struct Db(Mutex<Connection>);

fn table_to_map(conn: &Connection, sql: &str) -> Result<Map<String, Value>, String> {
    let mut out = Map::new();
    let mut st = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (k, v) = row.map_err(|e| e.to_string())?;
        out.insert(k, serde_json::from_str(&v).unwrap_or(Value::Null));
    }
    Ok(out)
}

#[tauri::command]
fn load_all(db: tauri::State<Db>) -> Result<String, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let entries = table_to_map(&conn, "select datum, data from pass")?;
    let history = table_to_map(&conn, "select manad, data from history")?;
    let settings: Value = conn
        .query_row("select data from settings where id = 1", [], |r| {
            r.get::<_, String>(0)
        })
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    Ok(json!({ "entries": entries, "history": history, "settings": settings }).to_string())
}

#[tauri::command]
fn save_day(db: tauri::State<Db>, datum: String, data: Option<String>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    match data {
        Some(d) => conn
            .execute(
                "insert into pass(datum, data) values(?1, ?2)
                 on conflict(datum) do update set data = ?2",
                params![datum, d],
            )
            .map(|_| ())
            .map_err(|e| e.to_string()),
        None => conn
            .execute("delete from pass where datum = ?1", params![datum])
            .map(|_| ())
            .map_err(|e| e.to_string()),
    }
}

#[tauri::command]
fn save_settings(db: tauri::State<Db>, data: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "insert into settings(id, data) values(1, ?1)
         on conflict(id) do update set data = ?1",
        params![data],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_history(db: tauri::State<Db>, manad: String, data: Option<String>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    match data {
        Some(d) => conn
            .execute(
                "insert into history(manad, data) values(?1, ?2)
                 on conflict(manad) do update set data = ?2",
                params![manad, d],
            )
            .map(|_| ())
            .map_err(|e| e.to_string()),
        None => conn
            .execute("delete from history where manad = ?1", params![manad])
            .map(|_| ())
            .map_err(|e| e.to_string()),
    }
}

#[tauri::command]
fn import_all(db: tauri::State<Db>, data: String) -> Result<(), String> {
    let v: Value = serde_json::from_str(&data).map_err(|e| e.to_string())?;
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("delete from pass", []).map_err(|e| e.to_string())?;
    tx.execute("delete from history", []).map_err(|e| e.to_string())?;
    if let Some(entries) = v.get("entries").and_then(|x| x.as_object()) {
        for (k, val) in entries {
            tx.execute(
                "insert into pass(datum, data) values(?1, ?2)",
                params![k, val.to_string()],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    if let Some(hist) = v.get("history").and_then(|x| x.as_object()) {
        for (k, val) in hist {
            tx.execute(
                "insert into history(manad, data) values(?1, ?2)",
                params![k, val.to_string()],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    if let Some(st) = v.get("settings") {
        tx.execute(
            "insert into settings(id, data) values(1, ?1)
             on conflict(id) do update set data = ?1",
            params![st.to_string()],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = Connection::open(dir.join("timebilling.db"))?;
            conn.execute_batch(
                "create table if not exists pass(datum text primary key, data text not null);
                 create table if not exists settings(id integer primary key check(id = 1), data text not null);
                 create table if not exists history(manad text primary key, data text not null);",
            )?;
            app.manage(Db(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_all,
            save_day,
            save_settings,
            save_history,
            import_all
        ])
        .run(tauri::generate_context!())
        .expect("fel vid start av Time Billing");
}
