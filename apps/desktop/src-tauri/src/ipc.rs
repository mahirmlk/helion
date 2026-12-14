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

pub fn validate_agent_event(value: JsonValue) -> io::Result<JsonValue> {
    let object = value.as_object().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidData, "agent event must be an object")
    })?;
    let event_type = object
        .get("type")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "agent event has no type"))?;
    let string = |key: &str| {
        object.get(key).and_then(JsonValue::as_str).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("agent event {event_type} has invalid {key}"),
            )
        })
    };
    let number = |key: &str| {
        object.get(key).and_then(JsonValue::as_f64).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("agent event {event_type} has invalid {key}"),
            )
        })
    };
    let object_field = |key: &str| {
        object
            .get(key)
            .and_then(JsonValue::as_object)
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("agent event {event_type} has invalid {key}"),
                )
            })
    };
    let array_field = |key: &str| {
        object
            .get(key)
            .and_then(JsonValue::as_array)
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("agent event {event_type} has invalid {key}"),
                )
            })
    };
    let valid_permission_action = |value: Option<&JsonValue>, require_reason: bool| {
        let Some(action) = value.and_then(JsonValue::as_object) else {
            return false;
        };
        let required = |key: &str| action.get(key).and_then(JsonValue::as_str).is_some();
        let valid_kind = match action.get("kind").and_then(JsonValue::as_str) {
            Some("file_read" | "file_write") => required("path"),
            Some("shell") => required("command") && required("cwd"),
            Some("network") => required("url"),
            Some("subagent") => required("tool") && required("task"),
            Some("other") => required("tool"),
            _ => false,
        };
        let valid_origin = action
            .get("origin")
            .map(|origin| {
                matches!(
                    origin.as_str(),
                    Some("builtin" | "mcp" | "plugin" | "skill" | "subagent" | "external")
                )
            })
            .unwrap_or(true);
        let valid_optionals = action
            .get("sensitive")
            .map(JsonValue::is_boolean)
            .unwrap_or(true)
            && ["tool", "source", "argsDigest"]
                .iter()
                .all(|key| action.get(*key).map(JsonValue::is_string).unwrap_or(true));
        valid_kind && valid_origin && valid_optionals && (!require_reason || required("reason"))
    };
    let valid_permission_source = |value: Option<&JsonValue>| {
        let Some(source) = value.and_then(JsonValue::as_object) else {
            return false;
        };
        matches!(
            source.get("kind").and_then(JsonValue::as_str),
            Some("rule" | "remembered" | "user" | "default" | "engine")
        ) && source.get("label").and_then(JsonValue::as_str).is_some()
            && source.get("rule").map(JsonValue::is_string).unwrap_or(true)
    };
    let valid_permission_answer = |value: Option<&JsonValue>| {
        value
            .map(|answer| {
                matches!(
                    answer.as_str(),
                    Some("allow" | "deny" | "allow_session" | "allow_always" | "deny_always")
                )
            })
            .unwrap_or(true)
    };
    let valid = match event_type {
        "session_start" => string("session_id").is_ok() && string("model").is_ok(),
        "status" => {
            matches!(string("status"), Ok("thinking"))
                || (matches!(string("status"), Ok("tool_executing")) && string("tool").is_ok())
        }
        "message_start" => matches!(string("role"), Ok("assistant" | "user")),
        "text_delta" | "thinking_delta" => string("delta").is_ok(),
        "thinking_end" => true,
        "tool_call_start" => string("id").is_ok() && string("name").is_ok(),
        "tool_call_delta" => string("id").is_ok() && string("arguments_delta").is_ok(),
        "tool_call_end" => {
            string("id").is_ok() && string("name").is_ok() && object.contains_key("arguments")
        }
        "tool_result" => {
            string("id").is_ok()
                && string("name").is_ok()
                && string("output").is_ok()
                && object
                    .get("is_error")
                    .and_then(JsonValue::as_bool)
                    .is_some()
                && number("duration_ms").is_ok()
        }
        "permission_required" => {
            valid_permission_action(object.get("request"), true) && string("requestId").is_ok()
        }
        "permission_resolved" => {
            valid_permission_action(object.get("request"), true)
                && string("requestId").is_ok()
                && matches!(string("decision"), Ok("allow" | "deny"))
                && object
                    .get("scope")
                    .map(|scope| matches!(scope.as_str(), Some("once" | "session" | "always")))
                    .unwrap_or(true)
                && valid_permission_answer(object.get("answer"))
        }
        "permission_decision" => {
            valid_permission_action(object.get("request"), false)
                && matches!(string("decision"), Ok("allow" | "deny" | "ask"))
                && valid_permission_source(object.get("source"))
                && object
                    .get("scope")
                    .map(|scope| matches!(scope.as_str(), Some("once" | "session" | "always")))
                    .unwrap_or(true)
                && valid_permission_answer(object.get("answer"))
        }
        "usage" => {
            number("input_tokens").is_ok()
                && number("output_tokens").is_ok()
                && number("cost_usd").is_ok()
        }
        "compaction" => {
            number("before_tokens").is_ok()
                && number("after_tokens").is_ok()
                && string("summary").is_ok()
        }
        "edit_ghost" => {
            string("id").is_ok()
                && string("name").is_ok()
                && object.get("ready").and_then(JsonValue::as_bool).is_some()
        }
        "plan_proposed" => array_field("steps").is_ok() && string("text").is_ok(),
        "plan_step_status" => {
            string("planId").is_ok()
                && string("stepId").is_ok()
                && number("stepIndex").is_ok()
                && matches!(
                    string("status"),
                    Ok("pending" | "running" | "done" | "error")
                )
        }
        "message_end" => matches!(
            string("finish_reason"),
            Ok("stop" | "tool_use" | "max_tokens" | "error" | "plan")
        ),
        "error" => object_field("error")
            .ok()
            .and_then(|error| error.get("message"))
            .and_then(JsonValue::as_str)
            .is_some(),
        "verification" => object_field("result").is_ok(),
        "run_metrics" => object_field("metrics").is_ok(),
        "session_end" => matches!(
            string("reason"),
            Ok("completed" | "aborted" | "error" | "budget_exceeded" | "max_steps" | "plan")
        ),
        _ => false,
    };
    if !valid {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("invalid or unsupported agent event: {event_type}"),
        ));
    }
    Ok(value)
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
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "IPC frame must not be empty",
                ));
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
            on_frame(validate_agent_event(decode_frame(&frame)?)?);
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

    #[tokio::test]
    async fn closes_frame_pump_on_invalid_messagepack() {
        let (mut writer, reader) = tokio::io::duplex(32);
        writer
            .write_all(&[0, 0, 0, 1, 0xa1])
            .await
            .expect("write frame");
        drop(writer);

        let result = pump_frames(reader, |_| {}).await;
        assert_eq!(
            result
                .expect_err("invalid frame must close transport")
                .kind(),
            io::ErrorKind::Other
        );
    }

    #[tokio::test]
    async fn closes_frame_pump_on_zero_length_frame() {
        let (mut writer, reader) = tokio::io::duplex(32);
        writer.write_all(&[0, 0, 0, 0]).await.expect("write frame");
        drop(writer);

        let result = pump_frames(reader, |_| {}).await;
        assert_eq!(
            result.expect_err("empty frame must close transport").kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[tokio::test]
    async fn closes_frame_pump_on_unknown_agent_event() {
        let (mut writer, reader) = tokio::io::duplex(128);
        let frame =
            encode_frame(&serde_json::json!({ "type": "unknown_event" })).expect("encode event");
        writer.write_all(&frame).await.expect("write frame");
        drop(writer);

        let result = pump_frames(reader, |_| {}).await;
        assert_eq!(
            result
                .expect_err("unknown event must close transport")
                .kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn rejects_malformed_permission_events_before_the_webview_boundary() {
        let missing_request = serde_json::json!({
            "type": "permission_required",
            "requestId": "perm_1"
        });
        let invalid_decision = serde_json::json!({
            "type": "permission_resolved",
            "request": {
                "kind": "shell",
                "command": "echo safe",
                "cwd": "C:/workspace",
                "reason": "tool call: shell"
            },
            "requestId": "perm_1",
            "decision": "allow_all"
        });
        let invalid_request = serde_json::json!({
            "type": "permission_required",
            "request": { "kind": "unknown", "reason": "tool call: unknown" },
            "requestId": "perm_2"
        });

        assert!(validate_agent_event(missing_request).is_err());
        assert!(validate_agent_event(invalid_decision).is_err());
        assert!(validate_agent_event(invalid_request).is_err());
    }

    #[test]
    fn accepts_expected_terminal_and_text_events() {
        assert!(validate_agent_event(serde_json::json!({
            "type": "text_delta",
            "delta": "hello"
        }))
        .is_ok());
        assert!(validate_agent_event(serde_json::json!({
            "type": "session_end",
            "reason": "completed"
        }))
        .is_ok());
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
