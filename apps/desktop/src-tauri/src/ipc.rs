//! MessagePack framed IPC transport between the Tauri host and the `helion`
//! sidecar over a Unix domain socket / Named Pipe.
//!
//! Framing mirrors `packages/daemon/src/ipc/frame.ts`:
//! `[u32 BE payload length][msgpack bytes]`.
//!
//! The host acts as the **client**; the `helion run --headless --ipc <path>`
//! sidecar acts as the **server**. AgentEvents flow sidecar -> host,
//! commands (user_message / permission_decision / switch_model) flow
//! host -> sidecar.

use std::io;
use std::time::Duration;

use serde_json::Value as JsonValue;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

#[cfg(unix)]
pub type Conn = tokio::net::UnixStream;

#[cfg(windows)]
pub type Conn = tokio::net::windows::named_pipe::NamedPipeClient;

#[cfg(unix)]
pub type ReadHalf = tokio::io::ReadHalf<tokio::net::UnixStream>;

#[cfg(windows)]
pub type ReadHalf = tokio::io::ReadHalf<tokio::net::windows::named_pipe::NamedPipeClient>;

#[cfg(unix)]
pub type WriteHalf = tokio::io::WriteHalf<tokio::net::UnixStream>;

#[cfg(windows)]
pub type WriteHalf = tokio::io::WriteHalf<tokio::net::windows::named_pipe::NamedPipeClient>;

pub const MAX_FRAME: usize = 16 * 1024 * 1024;

/// Bytes of entropy in the IPC auth token and in the socket path suffix.
const AUTH_TOKEN_BYTES: usize = 32;

/// Fill `buf` with cryptographically secure random bytes.
fn random_bytes(buf: &mut [u8]) -> io::Result<()> {
    getrandom::fill(buf).map_err(|e| io::Error::other(format!("no secure random source: {e}")))
}

/// Hex-encode a byte slice.
fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// A shared secret the host and the sidecar use to authenticate the IPC
/// handshake.
///
/// The socket path is not a secret: it is derived from the process id and can
/// be listed by any local process. A client must therefore present this
/// token in its first frame before the sidecar routes anything to it.
pub fn generate_auth_token() -> io::Result<String> {
    let mut buf = [0u8; AUTH_TOKEN_BYTES];
    random_bytes(&mut buf)?;
    Ok(hex(&buf))
}

/// A random suffix that makes the socket path unguessable.
fn random_suffix() -> io::Result<String> {
    let mut buf = [0u8; 8];
    random_bytes(&mut buf)?;
    Ok(hex(&buf))
}

/// The frame the host must send first to authenticate the connection.
pub fn auth_frame(token: &str) -> JsonValue {
    serde_json::json!({ "type": "auth", "protocol_version": 1, "token": token })
}

/// A socket path the sidecar will bind and we will connect to.
///
/// The path carries a random component so it cannot be guessed, and on POSIX
/// it lives in a directory only the current user can enter.
pub fn default_socket_path() -> io::Result<String> {
    let suffix = random_suffix()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("helion-{}-{suffix}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        // 0700: only the current user may traverse into the directory, so
        // only the current user can reach the socket inside it.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
        Ok(dir.join("sidecar.sock").to_string_lossy().into_owned())
    }
    #[cfg(windows)]
    {
        Ok(format!(r"\\.\pipe\helion-{}-{suffix}", std::process::id()))
    }
}

/// Connect to the sidecar socket, retrying until it is bound.
pub async fn connect(path: &str, attempts: u32, delay: Duration) -> io::Result<Conn> {
    let mut last: Option<io::Error> = None;
    for _ in 0..attempts {
        #[cfg(unix)]
        {
            match tokio::net::UnixStream::connect(path).await {
                Ok(conn) => return Ok(conn),
                Err(e) => last = Some(e),
            }
        }
        #[cfg(windows)]
        {
            use tokio::net::windows::named_pipe::ClientOptions;
            match ClientOptions::new().open(path) {
                Ok(client) => return Ok(client),
                Err(e) => last = Some(e),
            }
        }
        tokio::time::sleep(delay).await;
    }
    Err(last.unwrap_or_else(|| io::Error::new(io::ErrorKind::TimedOut, "ipc connect failed")))
}

/// Encode one command as a MessagePack frame (same wire format as the TS
/// side). Uses `rmp-serde` for encoding.
pub fn encode_frame(value: &JsonValue) -> io::Result<Vec<u8>> {
    let payload = rmp_serde::to_vec_named(value).map_err(io::Error::other)?;
    if payload.len() > MAX_FRAME {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("frame too large: {} bytes", payload.len()),
        ));
    }
    let mut frame = Vec::with_capacity(4 + payload.len());
    frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    frame.extend_from_slice(&payload);
    Ok(frame)
}

/// Decode one consumed frame buffer (header + payload) into a JSON value.
/// Handles the common `rmpv::Value` shapes produced by `@msgpack/msgpack`.
pub fn decode_frame(buffer: &[u8]) -> io::Result<JsonValue> {
    if buffer.len() < 4 {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "frame missing 4-byte length header",
        ));
    }
    let len = u32::from_be_bytes([buffer[0], buffer[1], buffer[2], buffer[3]]) as usize;
    if len == 0 || len > MAX_FRAME || buffer.len() < 4 + len {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "frame payload truncated or oversized",
        ));
    }
    rmp_to_json(&buffer[4..4 + len])
}

/// Convert msgpack bytes into a JSON value using `rmpv` (decode) + a manual
/// `rmpv::Value -> serde_json::Value` walk.
fn rmp_to_json(payload: &[u8]) -> io::Result<JsonValue> {
    let value =
        rmpv::decode::read_value_with_max_depth(&mut &payload[..], 64).map_err(io::Error::other)?;
    Ok(rmp_value_to_json(value))
}

fn rmp_value_to_json(value: rmpv::Value) -> JsonValue {
    use rmpv::Value::*;
    match value {
        Nil => JsonValue::Null,
        Boolean(b) => JsonValue::Bool(b),
        Integer(i) => match (i.as_i64(), i.as_u64()) {
            (Some(v), _) => v.into(),
            (None, Some(v)) => v.into(),
            (None, None) => JsonValue::Null,
        },
        F32(f) => f.into(),
        F64(f) => f.into(),
        String(s) => JsonValue::String(s.into_str().unwrap_or_default().to_string()),
        Array(items) => JsonValue::Array(items.into_iter().map(rmp_value_to_json).collect()),
        Map(items) => JsonValue::Object(
            items
                .into_iter()
                .map(|(k, v)| (rmp_key_to_string(k), rmp_value_to_json(v)))
                .collect(),
        ),
        Binary(b) => JsonValue::String(format!("<binary:{}>", b.len())),
        Ext(code, data) => JsonValue::String(format!("<ext:{code}:{}>", data.len())),
    }
}

fn rmp_key_to_string(key: rmpv::Value) -> String {
    use rmpv::Value::*;
    match key {
        String(s) => s.into_str().unwrap_or_default(),
        Integer(i) => match (i.as_i64(), i.as_u64()) {
            (Some(v), _) => v.to_string(),
            (None, Some(v)) => v.to_string(),
            (None, None) => "".to_string(),
        },
        Boolean(b) => b.to_string(),
        Nil => "null".to_string(),
        other => format!("{other:?}"),
    }
}

/// Read frames continuously from a socket, invoking `on_frame` per message.
/// Returns when EOF / error is hit.
pub async fn pump_frames<R, F>(mut reader: R, mut on_frame: F) -> io::Result<()>
where
    R: AsyncRead + Unpin,
    F: FnMut(JsonValue),
{
    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    let mut scratch = [0u8; 64 * 1024];
    loop {
        let n = reader.read(&mut scratch).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&scratch[..n]);
        while buf.len() >= 4 {
            let len = u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
            if len == 0 {
                buf.drain(..4);
                continue;
            }
            // A corrupt or malicious length prefix must not pin memory: drop
            // the connection instead of buffering up to 4 GiB. Matches the
            // 16 MiB cap in packages/daemon/src/ipc/frame.ts.
            if len > MAX_FRAME {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("frame too large: {len} bytes"),
                ));
            }
            if buf.len() < 4 + len {
                break;
            }
            let frame = buf[..4 + len].to_vec();
            buf.drain(..4 + len);
            match decode_frame(&frame) {
                Ok(value) => on_frame(value),
                Err(e) => tracing::warn!(target: "ipc", "bad frame: {e}"),
            }
        }
    }
    Ok(())
}

/// Write one command frame to the sidecar socket.
pub async fn write_frame<W>(writer: &mut W, value: &JsonValue) -> io::Result<()>
where
    W: AsyncWrite + Unpin,
{
    let frame = encode_frame(value)?;
    writer.write_all(&frame).await?;
    writer.flush().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_token_is_32_random_bytes_hex() {
        let token = generate_auth_token().expect("token");
        assert_eq!(token.len(), AUTH_TOKEN_BYTES * 2);
        assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
        // Two calls must not produce the same secret.
        assert_ne!(token, generate_auth_token().expect("token"));
    }

    #[test]
    fn auth_frame_carries_the_token() {
        let frame = auth_frame("abc123");
        assert_eq!(frame["type"], "auth");
        assert_eq!(frame["protocol_version"], 1);
        assert_eq!(frame["token"], "abc123");
    }

    #[test]
    fn rejects_messagepack_beyond_maximum_nesting_depth() {
        let payload = [vec![0x91; 65], vec![0xa0]].concat();
        let mut frame = Vec::with_capacity(4 + payload.len());
        frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        frame.extend_from_slice(&payload);
        assert!(decode_frame(&frame).is_err());
    }

    #[test]
    fn socket_path_is_not_predictable() {
        let a = default_socket_path().expect("path");
        let b = default_socket_path().expect("path");
        assert_ne!(a, b, "socket path must carry a random component");
    }

    #[cfg(unix)]
    #[test]
    fn socket_directory_is_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let path = default_socket_path().expect("path");
        let dir = std::path::Path::new(&path)
            .parent()
            .expect("socket path has a parent");
        let mode = std::fs::metadata(dir)
            .expect("metadata")
            .permissions()
            .mode();
        assert_eq!(
            mode & 0o777,
            0o700,
            "socket dir must not be world-accessible"
        );
    }
}
