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

/// A socket path the sidecar will bind and we will connect to.
pub fn default_socket_path() -> String {
    #[cfg(unix)]
    {
        std::env::temp_dir()
            .join(format!("helion-{}.sock", std::process::id()))
            .to_string_lossy()
            .into_owned()
    }
    #[cfg(windows)]
    {
        format!(r"\\.\pipe\helion-{}", std::process::id())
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
    let value = rmpv::decode::read_value(&mut &payload[..]).map_err(io::Error::other)?;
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
pub async fn pump_frames<R, F>(
    mut reader: R,
    mut on_frame: F,
) -> io::Result<()>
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
