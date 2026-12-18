//! Backup encryption and the app lock password.
//!
//! Encrypted backup file layout (`.mcrmbak`, same extension as plain backups):
//!
//! ```text
//! b"MCRMENC1"            8 bytes, marks the file as encrypted
//! header length          u32 little-endian
//! header                 JSON (see `Header`): KDF salt and costs, nonce prefix,
//!                        chunk size, and the manifest encrypted on its own so the
//!                        Backups list can show record counts without decrypting
//!                        the whole file
//! chunks                 the plain backup zip, AES-256-GCM in 1 MiB chunks
//! ```
//!
//! Chunks use the STREAM construction: nonce = 7-byte random prefix, 4-byte
//! big-endian chunk counter, 1 byte that is 1 on the last chunk. A reordered,
//! dropped or truncated chunk fails authentication. The whole header (magic and
//! length included) is the associated data of every chunk, so it can't be
//! edited either.
//!
//! The key is derived from the passphrase with Argon2id and a random salt. The
//! salt identifies the key: the app keeps derived keys, never passphrases.

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, Key, KeyInit, Nonce};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};
use std::path::Path;
use zeroize::Zeroizing;

pub const MAGIC: &[u8; 8] = b"MCRMENC1";
const CHUNK: usize = 1024 * 1024;
const TAG: usize = 16;
const MANIFEST_AAD: &[u8] = b"MCRMENC1 manifest";
pub const MIN_PASSPHRASE: usize = 10;

/// Argon2id costs. 64 MiB and 3 passes takes well under a second on a laptop.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct KdfParams {
    pub salt: String,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl KdfParams {
    pub fn new_random() -> Self {
        let mut salt = [0u8; 16];
        OsRng.fill_bytes(&mut salt);
        KdfParams { salt: hex::encode(salt), m_cost: 64 * 1024, t_cost: 3, p_cost: 1 }
    }
}

/// A derived backup key, identified by its salt.
#[derive(Clone)]
pub struct BackupKey {
    pub params: KdfParams,
    key: Zeroizing<[u8; 32]>,
}

impl BackupKey {
    pub fn derive(passphrase: &str, params: KdfParams) -> Result<Self, String> {
        let salt = hex::decode(&params.salt).map_err(|_| "Backup key salt is damaged".to_string())?;
        let argon = Argon2::new(
            Algorithm::Argon2id,
            Version::V0x13,
            Params::new(params.m_cost, params.t_cost, params.p_cost, Some(32)).map_err(|e| e.to_string())?,
        );
        let mut key = Zeroizing::new([0u8; 32]);
        argon
            .hash_password_into(passphrase.as_bytes(), &salt, key.as_mut())
            .map_err(|e| format!("Could not derive the backup key: {e}"))?;
        Ok(BackupKey { params, key })
    }

    /// Stored form (hex key). Kept in the app's own data folder, next to the
    /// unencrypted live database, so it adds nothing an attacker there lacks;
    /// it never goes into a backup or the backup folder.
    pub fn to_stored(&self) -> StoredKey {
        StoredKey { kdf: self.params.clone(), key: hex::encode(self.key.as_ref()) }
    }

    pub fn from_stored(s: &StoredKey) -> Result<Self, String> {
        let bytes = Zeroizing::new(hex::decode(&s.key).map_err(|_| "Stored backup key is damaged".to_string())?);
        let key: [u8; 32] = bytes.as_slice().try_into().map_err(|_| "Stored backup key is damaged".to_string())?;
        Ok(BackupKey { params: s.kdf.clone(), key: Zeroizing::new(key) })
    }

    fn cipher(&self) -> Aes256Gcm {
        Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(self.key.as_ref()))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredKey {
    pub kdf: KdfParams,
    pub key: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Header {
    pub v: u32,
    pub kdf: KdfParams,
    pub nonce_prefix: String,
    pub chunk_size: u32,
    pub manifest_nonce: String,
    pub manifest: String,
}

fn chunk_nonce(prefix: &[u8; 7], counter: u32, last: bool) -> [u8; 12] {
    let mut n = [0u8; 12];
    n[..7].copy_from_slice(prefix);
    n[7..11].copy_from_slice(&counter.to_be_bytes());
    n[11] = last as u8;
    n
}

pub fn is_encrypted(path: &Path) -> bool {
    let mut buf = [0u8; 8];
    File::open(path).and_then(|mut f| f.read_exact(&mut buf)).is_ok() && &buf == MAGIC
}

/// Reads the magic, length and header. Returns the header and its raw bytes
/// (magic + length + JSON), which are the chunks' associated data.
fn read_header_raw(reader: &mut impl Read) -> Result<(Header, Vec<u8>), String> {
    let mut magic = [0u8; 8];
    reader.read_exact(&mut magic).map_err(|_| "Not an encrypted Music CRM backup".to_string())?;
    if &magic != MAGIC {
        return Err("Not an encrypted Music CRM backup".into());
    }
    let mut len = [0u8; 4];
    reader.read_exact(&mut len).map_err(|_| "Encrypted backup is damaged".to_string())?;
    let n = u32::from_le_bytes(len) as usize;
    if n > 1024 * 1024 {
        return Err("Encrypted backup is damaged".into());
    }
    let mut json = vec![0u8; n];
    reader.read_exact(&mut json).map_err(|_| "Encrypted backup is damaged".to_string())?;
    let header: Header = serde_json::from_slice(&json).map_err(|_| "Encrypted backup is damaged".to_string())?;
    if header.v != 1 {
        return Err("This backup was encrypted by a newer version of Music CRM. Please update the app first.".into());
    }
    let mut raw = Vec::with_capacity(12 + n);
    raw.extend_from_slice(MAGIC);
    raw.extend_from_slice(&len);
    raw.extend_from_slice(&json);
    Ok((header, raw))
}

pub fn read_header(path: &Path) -> Result<Header, String> {
    let mut f = BufReader::new(File::open(path).map_err(|e| format!("Could not open backup: {e}"))?);
    Ok(read_header_raw(&mut f)?.0)
}

pub const WRONG_PASSPHRASE: &str = "That passphrase doesn't open this backup.";

/// Decrypts the manifest stored in the header. Fails with `WRONG_PASSPHRASE`
/// if `key` is not the key this backup was made with.
pub fn decrypt_manifest(header: &Header, key: &BackupKey) -> Result<Vec<u8>, String> {
    if header.kdf != key.params {
        return Err(WRONG_PASSPHRASE.into());
    }
    let nonce = hex::decode(&header.manifest_nonce).map_err(|_| "Encrypted backup is damaged".to_string())?;
    let ct = hex::decode(&header.manifest).map_err(|_| "Encrypted backup is damaged".to_string())?;
    if nonce.len() != 12 {
        return Err("Encrypted backup is damaged".into());
    }
    key.cipher()
        .decrypt(Nonce::from_slice(&nonce), Payload { msg: &ct, aad: MANIFEST_AAD })
        .map_err(|_| WRONG_PASSPHRASE.to_string())
}

/// Encrypts `plain` (a finished backup zip) into `out`.
pub fn encrypt_file(plain: &Path, out: &Path, key: &BackupKey, manifest_json: &[u8]) -> Result<(), String> {
    let cipher = key.cipher();
    let mut prefix = [0u8; 7];
    OsRng.fill_bytes(&mut prefix);
    let mut manifest_nonce = [0u8; 12];
    OsRng.fill_bytes(&mut manifest_nonce);
    let manifest_ct = cipher
        .encrypt(Nonce::from_slice(&manifest_nonce), Payload { msg: manifest_json, aad: MANIFEST_AAD })
        .map_err(|_| "Encryption failed".to_string())?;
    let header = Header {
        v: 1,
        kdf: key.params.clone(),
        nonce_prefix: hex::encode(prefix),
        chunk_size: CHUNK as u32,
        manifest_nonce: hex::encode(manifest_nonce),
        manifest: hex::encode(manifest_ct),
    };
    let json = serde_json::to_vec(&header).unwrap();
    let mut aad = Vec::with_capacity(12 + json.len());
    aad.extend_from_slice(MAGIC);
    aad.extend_from_slice(&(json.len() as u32).to_le_bytes());
    aad.extend_from_slice(&json);

    let mut input = BufReader::with_capacity(CHUNK, File::open(plain).map_err(|e| e.to_string())?);
    let file = File::create(out).map_err(|e| format!("Could not write to backup folder: {e}"))?;
    let mut w = BufWriter::new(file);
    w.write_all(&aad).map_err(|e| e.to_string())?;

    let mut buf = vec![0u8; CHUNK];
    let mut counter: u32 = 0;
    loop {
        let n = read_full(&mut input, &mut buf)?;
        let last = n < CHUNK || input.fill_buf().map_err(|e| e.to_string())?.is_empty();
        let nonce = chunk_nonce(&prefix, counter, last);
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce), Payload { msg: &buf[..n], aad: &aad })
            .map_err(|_| "Encryption failed".to_string())?;
        w.write_all(&ct).map_err(|e| e.to_string())?;
        if last {
            break;
        }
        counter = counter.checked_add(1).ok_or("Backup is too large to encrypt")?;
    }
    let f = w.into_inner().map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    Ok(())
}

/// Decrypts an encrypted backup into `out` (a plain backup zip).
pub fn decrypt_file(enc: &Path, out: &Path, key: &BackupKey) -> Result<(), String> {
    let mut input =
        BufReader::with_capacity(CHUNK + TAG, File::open(enc).map_err(|e| format!("Could not open backup: {e}"))?);
    let (header, aad) = read_header_raw(&mut input)?;
    decrypt_manifest(&header, key)?; // Fails fast on the wrong key.
    let chunk = header.chunk_size as usize;
    if chunk == 0 || chunk > 64 * 1024 * 1024 {
        return Err("Encrypted backup is damaged".into());
    }
    let prefix: [u8; 7] =
        hex::decode(&header.nonce_prefix).ok().and_then(|p| p.try_into().ok()).ok_or("Encrypted backup is damaged")?;
    let cipher = key.cipher();
    let mut w = BufWriter::new(File::create(out).map_err(|e| e.to_string())?);
    let mut buf = vec![0u8; chunk + TAG];
    let mut counter: u32 = 0;
    loop {
        let n = read_full(&mut input, &mut buf)?;
        if n < TAG {
            return Err("Encrypted backup is incomplete or damaged".into());
        }
        let last = n < chunk + TAG || input.fill_buf().map_err(|e| e.to_string())?.is_empty();
        let nonce = chunk_nonce(&prefix, counter, last);
        let pt = cipher
            .decrypt(Nonce::from_slice(&nonce), Payload { msg: &buf[..n], aad: &aad })
            .map_err(|_| "Encrypted backup is incomplete or damaged".to_string())?;
        w.write_all(&pt).map_err(|e| e.to_string())?;
        if last {
            break;
        }
        counter = counter.checked_add(1).ok_or("Encrypted backup is damaged")?;
    }
    w.flush().map_err(|e| e.to_string())?;
    Ok(())
}

fn read_full(r: &mut impl Read, buf: &mut [u8]) -> Result<usize, String> {
    let mut filled = 0;
    while filled < buf.len() {
        match r.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(filled)
}

// ---------- app lock password ----------

/// Hashes the app lock password with Argon2id (PHC string, salt included).
pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("Could not set the password: {e}"))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash).map(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok()).unwrap_or(false)
}

#[cfg(test)]
pub fn test_params() -> KdfParams {
    // Cheap costs so tests run fast; real keys use `KdfParams::new_random`.
    KdfParams { m_cost: 256, t_cost: 1, ..KdfParams::new_random() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(p: &str) -> BackupKey {
        BackupKey::derive(p, test_params()).unwrap()
    }

    fn round_trip(len: usize) {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("p.zip");
        let data: Vec<u8> = (0..len).map(|i| (i * 31 % 251) as u8).collect();
        std::fs::write(&plain, &data).unwrap();
        let k = key("correct horse battery");
        let enc = dir.path().join("e.mcrmbak");
        encrypt_file(&plain, &enc, &k, b"{\"m\":1}").unwrap();
        assert!(is_encrypted(&enc));
        assert!(!is_encrypted(&plain));
        let raw = std::fs::read(&enc).unwrap();
        assert!(!raw.windows(16).any(|w| len >= 16 && w == &data[..16]), "plaintext leaked");
        let out = dir.path().join("o.zip");
        decrypt_file(&enc, &out, &k).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), data);
        assert_eq!(decrypt_manifest(&read_header(&enc).unwrap(), &k).unwrap(), b"{\"m\":1}");
    }

    #[test]
    fn round_trips_at_chunk_boundaries() {
        for len in [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 2 * CHUNK + 7] {
            round_trip(len);
        }
    }

    #[test]
    fn wrong_key_and_tampering_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("p.zip");
        std::fs::write(&plain, vec![7u8; CHUNK + 100]).unwrap();
        let k = key("correct horse battery");
        let enc = dir.path().join("e.mcrmbak");
        encrypt_file(&plain, &enc, &k, b"{}").unwrap();
        let out = dir.path().join("o.zip");

        // Same passphrase, different salt: a different key.
        let other = key("correct horse battery");
        assert_eq!(decrypt_file(&enc, &out, &other).unwrap_err(), WRONG_PASSPHRASE);
        // Right salt, wrong passphrase.
        let wrong = BackupKey::derive("wrong passphrase!", k.params.clone()).unwrap();
        assert_eq!(decrypt_file(&enc, &out, &wrong).unwrap_err(), WRONG_PASSPHRASE);

        let good = std::fs::read(&enc).unwrap();
        // Flip one byte in the body.
        let mut bad = good.clone();
        let i = bad.len() - 50;
        bad[i] ^= 1;
        std::fs::write(&enc, &bad).unwrap();
        assert!(decrypt_file(&enc, &out, &k).unwrap_err().contains("damaged"));
        // Truncate to exactly the first chunk: the "last" flag no longer matches.
        let header_len = 12 + u32::from_le_bytes(good[8..12].try_into().unwrap()) as usize;
        std::fs::write(&enc, &good[..header_len + CHUNK + TAG]).unwrap();
        assert!(decrypt_file(&enc, &out, &k).unwrap_err().contains("damaged"));
    }

    #[test]
    fn stored_key_round_trips() {
        let k = key("correct horse battery");
        let back = BackupKey::from_stored(&k.to_stored()).unwrap();
        assert_eq!(back.params, k.params);
        assert_eq!(back.key.as_ref(), k.key.as_ref());
    }

    #[test]
    fn password_hash_verifies() {
        let h = hash_password("open sesame").unwrap();
        assert!(h.starts_with("$argon2id$"));
        assert!(verify_password("open sesame", &h));
        assert!(!verify_password("open sesam", &h));
        assert!(!verify_password("x", "not a hash"));
    }
}
