//! Rust-driven SQLite layer.
//!
//! Rust owns the schema, every SQL statement, and row validation. The
//! browser host (sql.js WASM) only executes the statements Rust hands it;
//! native hosts can execute the same statements with any SQLite driver.
//! IndexedDB remains the fallback when SQLite is unavailable, and the
//! SQLite file itself is persisted as an IndexedDB blob in the PWA.

use serde::{Deserialize, Serialize};

pub const SQLITE_SCHEMA_VERSION: u32 = 1;

pub const SCHEMA_SQL: &str = "
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  played_at TEXT NOT NULL,
  level_id TEXT,
  result TEXT,
  json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_games_played_at ON games(played_at DESC);
CREATE INDEX IF NOT EXISTS idx_games_level ON games(level_id);
CREATE TABLE IF NOT EXISTS analysis_cache (
  game_id TEXT PRIMARY KEY,
  updated_at TEXT NOT NULL,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '1');
";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SqlStatement {
    pub sql: String,
    pub params: Vec<String>,
}

fn stmt(sql: &str, params: Vec<String>) -> SqlStatement {
    SqlStatement {
        sql: sql.to_string(),
        params,
    }
}

/// Build the statement for a store operation. `payload_json` is the
/// operation's JSON payload (game record, id wrapper, cache entry, ...).
pub fn statement_for(op: &str, payload_json: &str) -> Result<SqlStatement, String> {
    let payload: serde_json::Value =
        serde_json::from_str(payload_json).unwrap_or(serde_json::Value::Null);
    let get = |key: &str| -> String {
        payload
            .get(key)
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string()
    };
    match op {
        "schema" => Ok(stmt(SCHEMA_SQL, vec![])),
        "load_games" => Ok(stmt(
            "SELECT json FROM games ORDER BY played_at DESC",
            vec![],
        )),
        "count_games" => Ok(stmt("SELECT COUNT(*) FROM games", vec![])),
        "save_game" => {
            validate_game_json(payload_json)?;
            Ok(stmt(
                "INSERT OR REPLACE INTO games (id, played_at, level_id, result, json) VALUES (?, ?, ?, ?, ?)",
                vec![
                    get("id"),
                    get("playedAt"),
                    get("levelId"),
                    get("result"),
                    payload_json.to_string(),
                ],
            ))
        }
        "delete_game" => Ok(stmt("DELETE FROM games WHERE id = ?", vec![get("id")])),
        "clear_games" => Ok(stmt("DELETE FROM games", vec![])),
        "get_analysis" => Ok(stmt(
            "SELECT json FROM analysis_cache WHERE game_id = ?",
            vec![get("gameId")],
        )),
        "put_analysis" => Ok(stmt(
            "INSERT OR REPLACE INTO analysis_cache (game_id, updated_at, json) VALUES (?, ?, ?)",
            vec![
                get("gameId"),
                get("updatedAt"),
                payload
                    .get("payload")
                    .map(|p| p.to_string())
                    .unwrap_or_else(|| "null".to_string()),
            ],
        )),
        other => Err(format!("unknown store op '{other}'")),
    }
}

/// A stored game row must carry the fields the archive depends on.
pub fn validate_game_json(json: &str) -> Result<(), String> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("invalid game JSON: {e}"))?;
    for key in ["id", "playedAt", "pgn", "result"] {
        match value.get(key).and_then(|v| v.as_str()) {
            Some(s) if !s.is_empty() => {}
            _ => return Err(format!("game record missing '{key}'")),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_creates_tables_and_indexes() {
        let s = statement_for("schema", "{}").unwrap();
        assert!(s.sql.contains("CREATE TABLE IF NOT EXISTS games"));
        assert!(s.sql.contains("idx_games_played_at"));
        assert!(s.sql.contains("analysis_cache"));
    }

    #[test]
    fn save_game_binds_columns_from_payload() {
        let payload = r#"{"id":"g1","playedAt":"2026-12-27T00:00:00Z","levelId":"casual","result":"1-0","pgn":"1. e4"}"#;
        let s = statement_for("save_game", payload).unwrap();
        assert_eq!(s.params[0], "g1");
        assert_eq!(s.params[2], "casual");
        assert_eq!(s.params[4], payload);
    }

    #[test]
    fn save_game_rejects_incomplete_record() {
        assert!(statement_for("save_game", r#"{"id":"g1"}"#).is_err());
    }

    #[test]
    fn unknown_op_errors() {
        assert!(statement_for("drop_everything", "{}").is_err());
    }
}
