use crate::vault;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use ed25519_dalek::{Signer, SigningKey};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{Manager, State};
use zeroize::Zeroizing;

pub struct Store {
    db: Mutex<Connection>,
    key: SigningKey,
}
type Result<T> = std::result::Result<T, String>;
fn error(e: rusqlite::Error) -> String {
    format!("SQLite: {e}")
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Profile {
    id: String,
    name: String,
    avatar: u8,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Message {
    id: String,
    peer: String,
    mine: bool,
    body: String,
    time: i64,
    delivered: bool,
}

fn valid_key(id: &str) -> bool {
    id.len() == 43 && B64.decode(id).is_ok_and(|bytes| bytes.len() == 32)
}
fn valid_profile(p: &Profile) -> bool {
    valid_key(&p.id)
        && !p.name.trim().is_empty()
        && p.name.chars().count() <= 28
        && !p.name.chars().any(char::is_control)
        && p.avatar < 6
}

impl Store {
    fn open(mut conn: Connection) -> Result<Self> {
        conn.execute_batch("PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS profile (
              singleton INTEGER PRIMARY KEY CHECK(singleton=1), secret BLOB NOT NULL,
              name TEXT NOT NULL DEFAULT '', avatar INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS messages (
              seq INTEGER PRIMARY KEY, peer TEXT NOT NULL, mine INTEGER NOT NULL,
              id TEXT NOT NULL, body TEXT NOT NULL, time INTEGER NOT NULL, delivered INTEGER NOT NULL,
              UNIQUE(peer,mine,id));
            CREATE INDEX IF NOT EXISTS by_peer ON messages(peer,seq);").map_err(error)?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(error)?;
        let secret: Option<Vec<u8>> = tx
            .query_row("SELECT secret FROM profile WHERE singleton=1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(error)?;
        let mut bytes = Zeroizing::new([0u8; 32]);
        if let Some(blob) = secret {
            let plain = vault::transform(&blob, false)?;
            if plain.len() != 32 {
                return Err("Некорректный ключ профиля".into());
            }
            bytes.copy_from_slice(&plain);
        } else {
            getrandom::fill(bytes.as_mut()).map_err(|e| e.to_string())?;
            let sealed = vault::transform(bytes.as_ref(), true)?;
            tx.execute(
                "INSERT INTO profile(singleton,secret) VALUES(1,?)",
                [sealed.as_slice()],
            )
            .map_err(error)?;
        }
        tx.commit().map_err(error)?;
        Ok(Self {
            db: Mutex::new(conn),
            key: SigningKey::from_bytes(&bytes),
        })
    }
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| "База занята".into())
    }
    fn id(&self) -> String {
        B64.encode(self.key.verifying_key().as_bytes())
    }
    fn insert(&self, m: &Message) -> Result<bool> {
        if !valid_key(&m.peer)
            || uuid::Uuid::try_parse(&m.id).is_err()
            || m.body.trim().is_empty()
            || m.body.len() > 8192
            || m.time <= 0
        {
            return Err("Некорректное сообщение".into());
        }
        let ack = !m.mine || m.peer == self.id();
        let n = self
            .lock()?
            .execute(
                "INSERT INTO messages(peer,mine,id,body,time,delivered) VALUES(?,?,?,?,?,?)
             ON CONFLICT(peer,mine,id) DO NOTHING",
                params![m.peer, m.mine, m.id, m.body, m.time, ack],
            )
            .map_err(error)?;
        Ok(n == 1)
    }
}

pub fn setup(app: &mut tauri::App) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let mut path = app.path().app_local_data_dir()?;
    // Separate disposable identities for integration tests on a single PC.
    if let Ok(tag) = std::env::var("DISTRIKE_TEST_PROFILE") {
        if tag.len() != 36 || uuid::Uuid::try_parse(&tag).is_err() {
            return Err("Некорректный UUID теста".into());
        }
        path = std::env::temp_dir().join("DiStrike-tests").join(tag);
    }
    std::fs::create_dir_all(&path)?;
    app.manage(Store::open(Connection::open(path.join("distrike.db"))?)?);
    Ok(())
}

#[tauri::command]
pub fn identity(store: State<'_, Store>) -> Result<Profile> {
    store
        .lock()?
        .query_row("SELECT name,avatar FROM profile", [], |r| {
            Ok(Profile {
                id: store.id(),
                name: r.get(0)?,
                avatar: r.get(1)?,
            })
        })
        .map_err(error)
}
#[tauri::command]
pub fn save_profile(store: State<'_, Store>, profile: Profile) -> Result<()> {
    if !valid_profile(&profile) || profile.id != store.id() {
        return Err("Проверьте имя и аватар".into());
    }
    store
        .lock()?
        .execute(
            "UPDATE profile SET name=?,avatar=?",
            params![profile.name, profile.avatar],
        )
        .map_err(error)?;
    Ok(())
}
#[tauri::command]
pub fn sign_session(store: State<'_, Store>, payload: String) -> Result<String> {
    let session = payload.starts_with("DiStrike/1/SDP:") && payload.len() <= 32768;
    let contact = payload.starts_with("DiStrike/1/Contact:") && payload.len() <= 512;
    if !session && !contact {
        return Err("Неверный формат сессии".into());
    }
    Ok(B64.encode(store.key.sign(payload.as_bytes()).to_bytes()))
}
#[tauri::command]
pub fn save_contact(store: State<'_, Store>, profile: Profile) -> Result<()> {
    if !valid_profile(&profile) || profile.id == store.id() {
        return Err("Некорректный контакт".into());
    }
    store
        .lock()?
        .execute(
            "INSERT INTO contacts VALUES(?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,avatar=excluded.avatar",
            params![profile.id, profile.name, profile.avatar],
        )
        .map_err(error)?;
    Ok(())
}
#[tauri::command]
pub fn contacts(store: State<'_, Store>) -> Result<Vec<Profile>> {
    store
        .lock()?
        .prepare("SELECT id,name,avatar FROM contacts ORDER BY rowid DESC")
        .map_err(error)?
        .query_map([], |r| {
            Ok(Profile {
                id: r.get(0)?,
                name: r.get(1)?,
                avatar: r.get(2)?,
            })
        })
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)
}
#[tauri::command]
pub fn save_message(store: State<'_, Store>, message: Message) -> Result<bool> {
    store.insert(&message)
}
#[tauri::command]
pub fn messages(
    store: State<'_, Store>,
    peer: String,
    pending: bool,
    limit: u32,
) -> Result<Vec<Message>> {
    let query = if pending {
        "SELECT id,mine,body,time,delivered FROM messages WHERE peer=? AND mine=1 AND delivered=0
         ORDER BY seq LIMIT ?"
    } else {
        "SELECT id,mine,body,time,delivered FROM messages WHERE peer=? ORDER BY seq DESC LIMIT ?"
    };
    let mut rows = store
        .lock()?
        .prepare(query)
        .map_err(error)?
        .query_map(params![peer, limit], |r| {
            Ok(Message {
                id: r.get(0)?,
                peer: peer.clone(),
                mine: r.get(1)?,
                body: r.get(2)?,
                time: r.get(3)?,
                delivered: r.get(4)?,
            })
        })
        .map_err(error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(error)?;
    if !pending {
        rows.reverse()
    }
    Ok(rows)
}
#[tauri::command]
pub fn acknowledge(store: State<'_, Store>, peer: String, id: String) -> Result<()> {
    store
        .lock()?
        .execute(
            "UPDATE messages SET delivered=1 WHERE mine=1 AND peer=? AND id=?",
            params![peer, id],
        )
        .map_err(error)?;
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn identity_survives_reopen_and_duplicates_do_not_overwrite() {
        let db = Store::open(Connection::open_in_memory().unwrap()).unwrap();
        let peer = db.id();
        let mut m = Message {
            id: "d5497b0e-b7f6-4832-9174-5c0ba05f9b37".into(),
            peer: peer.clone(),
            mine: true,
            body: "Привет".into(),
            time: 1,
            delivered: false,
        };
        assert!(db.insert(&m).unwrap());
        m.body = "дубль".into();
        assert!(!db.insert(&m).unwrap());
        m.body = "x".repeat(8193);
        assert!(db.insert(&m).is_err());
        let again = Store::open(db.db.into_inner().unwrap()).unwrap();
        assert_eq!(peer, again.id());
        let conn = again.lock().unwrap();
        let body: String = conn
            .query_row("SELECT body FROM messages", [], |r| r.get(0))
            .unwrap();
        assert_eq!(body, "Привет");
        let blob: Vec<u8> = conn
            .query_row("SELECT secret FROM profile", [], |r| r.get(0))
            .unwrap();
        assert_ne!(blob, again.key.to_bytes());
    }
}
