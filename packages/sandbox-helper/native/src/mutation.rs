use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_CONTENT_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    root: PathBuf,
    path: String,
    operation: Operation,
    expected: Option<Fingerprint>,
    content_bytes: usize,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Operation {
    Write,
    Remove,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fingerprint {
    size: u64,
    dev: Option<String>,
    ino: Option<String>,
    content_hash: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Response {
    committed: bool,
    conflict: bool,
    error: Option<String>,
}

pub fn run_stdio() -> Result<(), String> {
    let stdin = io::stdin();
    let mut input = stdin.lock();
    let header_len = read_u32(&mut input).map_err(|error| error.to_string())? as usize;
    if header_len == 0 || header_len > MAX_HEADER_BYTES {
        return write_response(Response {
            committed: false,
            conflict: false,
            error: Some("invalid mutation request header length".into()),
        });
    }
    let mut header = vec![0; header_len];
    input
        .read_exact(&mut header)
        .map_err(|error| format!("read mutation request: {error}"))?;
    let request: Request = match serde_json::from_slice(&header) {
        Ok(request) => request,
        Err(error) => {
            return write_response(Response {
                committed: false,
                conflict: false,
                error: Some(format!("invalid mutation request: {error}")),
            });
        }
    };
    if request.content_bytes > MAX_CONTENT_BYTES {
        return write_response(Response {
            committed: false,
            conflict: false,
            error: Some("mutation content exceeds the 64 MiB limit".into()),
        });
    }
    let mut content = vec![0; request.content_bytes];
    input
        .read_exact(&mut content)
        .map_err(|error| format!("read mutation content: {error}"))?;
    let result = apply(&request, &content);
    let response = match result {
        Ok(()) => Response {
            committed: true,
            conflict: false,
            error: None,
        },
        Err(MutationError::Conflict) => Response {
            committed: false,
            conflict: true,
            error: None,
        },
        Err(MutationError::Failed(message)) => Response {
            committed: false,
            conflict: false,
            error: Some(message),
        },
    };
    write_response(response)
}

fn read_u32(reader: &mut impl Read) -> io::Result<u32> {
    let mut bytes = [0; 4];
    reader.read_exact(&mut bytes)?;
    Ok(u32::from_le_bytes(bytes))
}

fn write_response(response: Response) -> Result<(), String> {
    let bytes = serde_json::to_vec(&response).map_err(|error| error.to_string())?;
    let mut output = io::stdout().lock();
    output
        .write_all(&(bytes.len() as u32).to_le_bytes())
        .and_then(|()| output.write_all(&bytes))
        .and_then(|()| output.flush())
        .map_err(|error| format!("write mutation response: {error}"))
}

#[derive(Debug)]
enum MutationError {
    Conflict,
    Failed(String),
}

#[cfg(unix)]
fn apply(request: &Request, content: &[u8]) -> Result<(), MutationError> {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

    fn failed(error: io::Error) -> MutationError {
        MutationError::Failed(error.to_string())
    }
    fn c_name(name: &str) -> Result<std::ffi::CString, MutationError> {
        std::ffi::CString::new(name).map_err(|_| MutationError::Failed("NUL in path".into()))
    }
    fn open_dir_at(parent: &OwnedFd, name: &std::ffi::CString) -> io::Result<OwnedFd> {
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC | libc::O_NOFOLLOW,
            )
        };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(unsafe { OwnedFd::from_raw_fd(fd) })
    }

    if request.content_bytes != content.len() {
        return Err(MutationError::Failed(
            "content frame length mismatch".into(),
        ));
    }
    let components = validate_relative_path(&request.path)?;
    let root = std::fs::canonicalize(&request.root)
        .map_err(|error| MutationError::Failed(format!("canonicalize workspace root: {error}")))?;
    let root_name = std::ffi::CString::new(root.to_string_lossy().as_bytes())
        .map_err(|_| MutationError::Failed("NUL in root path".into()))?;
    let root_fd = unsafe {
        libc::open(
            root_name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC | libc::O_NOFOLLOW,
        )
    };
    if root_fd < 0 {
        return Err(failed(io::Error::last_os_error()));
    }
    let mut parent = unsafe { OwnedFd::from_raw_fd(root_fd) };
    for component in &components[..components.len() - 1] {
        let name = c_name(component)?;
        match open_dir_at(&parent, &name) {
            Ok(next) => parent = next,
            Err(error)
                if error.kind() == io::ErrorKind::NotFound
                    && matches!(request.operation, Operation::Write) =>
            {
                let created = unsafe { libc::mkdirat(parent.as_raw_fd(), name.as_ptr(), 0o700) };
                if created < 0 {
                    let error = io::Error::last_os_error();
                    if error.kind() != io::ErrorKind::AlreadyExists {
                        return Err(failed(error));
                    }
                }
                parent = open_dir_at(&parent, &name).map_err(failed)?;
            }
            Err(error) => return Err(failed(error)),
        }
    }
    let target_name = c_name(components.last().expect("validated path has a file name"))?;
    if matches!(request.operation, Operation::Remove) {
        let current = read_target(&parent, &target_name).map_err(failed)?;
        if !matches_fingerprint(&current.0, &current.1, request.expected.as_ref()) {
            return Err(MutationError::Conflict);
        }
        let result = unsafe { libc::unlinkat(parent.as_raw_fd(), target_name.as_ptr(), 0) };
        if result < 0 {
            return Err(failed(io::Error::last_os_error()));
        }
        unsafe { libc::fsync(parent.as_raw_fd()) };
        return Ok(());
    }
    if request.expected.is_some() {
        let current = read_target(&parent, &target_name).map_err(failed)?;
        if !matches_fingerprint(&current.0, &current.1, request.expected.as_ref()) {
            return Err(MutationError::Conflict);
        }
    } else if target_exists(&parent, &target_name).map_err(failed)? {
        return Err(MutationError::Conflict);
    }
    let temporary = c_name(&format!(
        ".helion-tmp-{}-{}",
        std::process::id(),
        random_suffix()
    ))?;
    let temp_fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            temporary.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW,
            0o600,
        )
    };
    if temp_fd < 0 {
        return Err(failed(io::Error::last_os_error()));
    }
    let mut temp = unsafe { std::fs::File::from_raw_fd(temp_fd) };
    if let Err(error) = temp.write_all(content).and_then(|()| temp.sync_all()) {
        unsafe { libc::unlinkat(parent.as_raw_fd(), temporary.as_ptr(), 0) };
        return Err(failed(error));
    }
    drop(temp);
    if request.expected.is_none() {
        let linked = unsafe {
            libc::linkat(
                parent.as_raw_fd(),
                temporary.as_ptr(),
                parent.as_raw_fd(),
                target_name.as_ptr(),
                0,
            )
        };
        unsafe { libc::unlinkat(parent.as_raw_fd(), temporary.as_ptr(), 0) };
        if linked < 0 {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::AlreadyExists {
                return Err(MutationError::Conflict);
            }
            return Err(failed(error));
        }
    } else {
        let renamed = unsafe {
            libc::renameat(
                parent.as_raw_fd(),
                temporary.as_ptr(),
                parent.as_raw_fd(),
                target_name.as_ptr(),
            )
        };
        if renamed < 0 {
            let error = io::Error::last_os_error();
            unsafe { libc::unlinkat(parent.as_raw_fd(), temporary.as_ptr(), 0) };
            return Err(failed(error));
        }
    }
    unsafe { libc::fsync(parent.as_raw_fd()) };
    Ok(())
}

#[cfg(windows)]
fn apply(request: &Request, content: &[u8]) -> Result<(), MutationError> {
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::{AsHandle, AsRawHandle, FromRawHandle, IntoRawHandle, OwnedHandle};

    type Handle = *mut core::ffi::c_void;
    type NtStatus = i32;

    #[repr(C)]
    struct UnicodeString {
        length: u16,
        maximum_length: u16,
        buffer: *mut u16,
    }

    #[repr(C)]
    struct ObjectAttributes {
        length: u32,
        root_directory: Handle,
        object_name: *mut UnicodeString,
        attributes: u32,
        security_descriptor: *mut core::ffi::c_void,
        security_quality_of_service: *mut core::ffi::c_void,
    }

    #[repr(C)]
    struct IoStatusBlock {
        status_or_pointer: *mut core::ffi::c_void,
        information: usize,
    }

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtCreateFile(
            file_handle: *mut Handle,
            desired_access: u32,
            object_attributes: *mut ObjectAttributes,
            io_status_block: *mut IoStatusBlock,
            allocation_size: *mut i64,
            file_attributes: u32,
            share_access: u32,
            create_disposition: u32,
            create_options: u32,
            ea_buffer: *mut core::ffi::c_void,
            ea_length: u32,
        ) -> NtStatus;
        fn NtSetInformationFile(
            file_handle: Handle,
            io_status_block: *mut IoStatusBlock,
            file_information: *mut core::ffi::c_void,
            length: u32,
            file_information_class: u32,
        ) -> NtStatus;
        fn RtlNtStatusToDosError(status: NtStatus) -> u32;
    }

    const OBJ_CASE_INSENSITIVE: u32 = 0x40;
    const FILE_READ_DATA: u32 = 0x0001;
    const FILE_WRITE_DATA: u32 = 0x0002;
    const FILE_APPEND_DATA: u32 = 0x0004;
    const FILE_READ_ATTRIBUTES: u32 = 0x0080;
    const FILE_ADD_FILE: u32 = 0x0002;
    const DELETE: u32 = 0x0001_0000;
    const SYNCHRONIZE: u32 = 0x0010_0000;
    const FILE_SHARE_READ: u32 = 0x1;
    const FILE_SHARE_WRITE: u32 = 0x2;
    const FILE_SHARE_DELETE: u32 = 0x4;
    const FILE_OPEN: u32 = 1;
    const FILE_CREATE: u32 = 2;
    const FILE_OPEN_IF: u32 = 3;
    const FILE_DIRECTORY_FILE: u32 = 0x1;
    const FILE_NON_DIRECTORY_FILE: u32 = 0x40;
    const FILE_SYNCHRONOUS_IO_NONALERT: u32 = 0x20;
    const FILE_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    const FILE_RENAME_INFORMATION_EX_CLASS: u32 = 65;
    const FILE_DISPOSITION_INFO_CLASS: i32 = 4;

    fn nt_error(status: NtStatus) -> io::Error {
        let code = unsafe { RtlNtStatusToDosError(status) };
        let mapped = io::Error::from_raw_os_error(code as i32);
        io::Error::new(
            mapped.kind(),
            format!("NTSTATUS 0x{:08x}: {mapped}", status as u32),
        )
    }

    fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
        text.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn open_relative(
        parent: Handle,
        name: &str,
        access: u32,
        share: u32,
        disposition: u32,
        options: u32,
        attributes: u32,
    ) -> io::Result<OwnedHandle> {
        let mut name: Vec<u16> = name.encode_utf16().collect();
        let byte_len = name
            .len()
            .checked_mul(2)
            .filter(|length| *length <= u16::MAX as usize)
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "path component too long")
            })?;
        let mut object_name = UnicodeString {
            length: byte_len as u16,
            maximum_length: byte_len as u16,
            buffer: name.as_mut_ptr(),
        };
        let mut object_attributes = ObjectAttributes {
            length: std::mem::size_of::<ObjectAttributes>() as u32,
            root_directory: parent,
            object_name: &mut object_name,
            attributes: OBJ_CASE_INSENSITIVE,
            security_descriptor: std::ptr::null_mut(),
            security_quality_of_service: std::ptr::null_mut(),
        };
        let mut handle: Handle = std::ptr::null_mut();
        let mut status_block = IoStatusBlock {
            status_or_pointer: std::ptr::null_mut(),
            information: 0,
        };
        let status = unsafe {
            NtCreateFile(
                &mut handle,
                access,
                &mut object_attributes,
                &mut status_block,
                std::ptr::null_mut(),
                attributes,
                share,
                disposition,
                options,
                std::ptr::null_mut(),
                0,
            )
        };
        if status < 0 {
            return Err(nt_error(status));
        }
        Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
    }

    fn info(
        handle: Handle,
    ) -> io::Result<windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION> {
        use windows_sys::Win32::Storage::FileSystem::GetFileInformationByHandle;
        let mut info = std::mem::MaybeUninit::uninit();
        if unsafe { GetFileInformationByHandle(handle, info.as_mut_ptr()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(unsafe { info.assume_init() })
    }

    fn read_handle(
        handle: &OwnedHandle,
    ) -> io::Result<(
        windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION,
        String,
    )> {
        use std::io::Read;
        let copy = handle.as_handle().try_clone_to_owned()?;
        let mut file = std::fs::File::from(copy);
        let info = info(file.as_raw_handle() as Handle)?;
        if info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT) != 0
            || info.nNumberOfLinks != 1
        {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "target is not a single-link regular file",
            ));
        }
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        Ok((info, hex_digest(&bytes)))
    }

    fn matches_fingerprint(
        info: &windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION,
        hash: &str,
        expected: Option<&Fingerprint>,
    ) -> bool {
        let Some(expected) = expected else {
            return false;
        };
        let size = ((info.nFileSizeHigh as u64) << 32) | info.nFileSizeLow as u64;
        let ino = ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64;
        size == expected.size
            && expected.content_hash == hash
            && expected
                .dev
                .as_deref()
                .is_none_or(|value| value == info.dwVolumeSerialNumber.to_string())
            && expected
                .ino
                .as_deref()
                .is_none_or(|value| value == ino.to_string())
    }

    fn rename_handle(handle: Handle, name: &str, replace: bool) -> io::Result<()> {
        use windows_sys::Win32::Storage::FileSystem::GetFileInformationByHandle;
        for (label, candidate) in [("temporary", handle)] {
            let mut details = std::mem::MaybeUninit::uninit();
            if unsafe { GetFileInformationByHandle(candidate, details.as_mut_ptr()) } == 0 {
                return Err(io::Error::new(
                    io::Error::last_os_error().kind(),
                    format!(
                        "{label} handle invalid before rename: {}",
                        io::Error::last_os_error()
                    ),
                ));
            }
        }
        let name: Vec<u16> = name.encode_utf16().collect();
        let root_offset = (std::mem::size_of::<u32>() + std::mem::align_of::<Handle>() - 1)
            & !(std::mem::align_of::<Handle>() - 1);
        let length_offset = root_offset + std::mem::size_of::<Handle>();
        let name_offset = length_offset + std::mem::size_of::<u32>();
        let mut buffer = vec![0u8; name_offset + name.len() * 2];
        let flags = if replace { 0x1u32 } else { 0 };
        buffer[..4].copy_from_slice(&flags.to_ne_bytes());
        // A null RootDirectory plus a simple basename is the native in-place
        // rename form: the destination stays in the temp file's held parent.
        buffer[root_offset..length_offset].fill(0);
        buffer[length_offset..name_offset]
            .copy_from_slice(&((name.len() * 2) as u32).to_ne_bytes());
        for (index, unit) in name.iter().enumerate() {
            buffer[name_offset + index * 2..name_offset + index * 2 + 2]
                .copy_from_slice(&unit.to_ne_bytes());
        }
        let mut status_block = IoStatusBlock {
            status_or_pointer: std::ptr::null_mut(),
            information: 0,
        };
        let status = unsafe {
            NtSetInformationFile(
                handle,
                &mut status_block,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                FILE_RENAME_INFORMATION_EX_CLASS,
            )
        };
        if status < 0 {
            Err(nt_error(status))
        } else {
            Ok(())
        }
    }

    fn delete_handle(handle: Handle) -> io::Result<()> {
        use windows_sys::Win32::Storage::FileSystem::SetFileInformationByHandle;
        let disposition: u8 = 1;
        let result = unsafe {
            SetFileInformationByHandle(
                handle,
                FILE_DISPOSITION_INFO_CLASS,
                (&disposition as *const u8).cast(),
                std::mem::size_of_val(&disposition) as u32,
            )
        };
        if result == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }

    if request.content_bytes != content.len() {
        return Err(MutationError::Failed(
            "content frame length mismatch".into(),
        ));
    }
    let components = validate_relative_path(&request.path)?;
    let root_wide = wide(request.root.as_os_str());
    let root_handle = unsafe {
        windows_sys::Win32::Storage::FileSystem::CreateFileW(
            root_wide.as_ptr(),
            windows_sys::Win32::Storage::FileSystem::FILE_READ_ATTRIBUTES | 0x0001 | FILE_ADD_FILE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            std::ptr::null(),
            windows_sys::Win32::Storage::FileSystem::OPEN_EXISTING,
            windows_sys::Win32::Storage::FileSystem::FILE_FLAG_BACKUP_SEMANTICS
                | windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT,
            std::ptr::null_mut(),
        )
    };
    if root_handle == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
        return Err(MutationError::Failed(format!(
            "open workspace root: {}",
            io::Error::last_os_error()
        )));
    }
    let mut parent = unsafe { OwnedHandle::from_raw_handle(root_handle) };
    let root_info = info(parent.as_raw_handle() as Handle)
        .map_err(|error| MutationError::Failed(format!("inspect workspace root: {error}")))?;
    if root_info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
        || root_info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
    {
        return Err(MutationError::Failed(
            "workspace root is not a plain directory".into(),
        ));
    }
    for component in &components[..components.len() - 1] {
        let options = FILE_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT | FILE_OPEN_REPARSE_POINT;
        let next = open_relative(
            parent.as_raw_handle() as Handle,
            component,
            FILE_READ_ATTRIBUTES | SYNCHRONIZE | 0x0001 | FILE_ADD_FILE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            FILE_OPEN,
            options,
            0,
        );
        parent = match next {
            Ok(handle) => handle,
            Err(error)
                if error.kind() == io::ErrorKind::NotFound
                    && request.operation == Operation::Write =>
            {
                match open_relative(
                    parent.as_raw_handle() as Handle,
                    component,
                    FILE_READ_ATTRIBUTES | SYNCHRONIZE | 0x0001 | FILE_ADD_FILE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    FILE_OPEN_IF,
                    options,
                    FILE_ATTRIBUTE_DIRECTORY,
                ) {
                    Ok(handle) => handle,
                    Err(error) => {
                        return Err(MutationError::Failed(format!(
                            "create workspace directory {component}: {error}"
                        )))
                    }
                }
            }
            Err(error) => {
                return Err(MutationError::Failed(format!(
                    "open workspace directory {component}: {error}"
                )))
            }
        };
        let parent_info = info(parent.as_raw_handle() as Handle).map_err(|error| {
            MutationError::Failed(format!("inspect workspace directory: {error}"))
        })?;
        if parent_info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
            || parent_info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        {
            return Err(MutationError::Failed(
                "parent is not a plain directory".into(),
            ));
        }
    }
    let target = components.last().expect("validated path has a file name");
    let access = FILE_READ_ATTRIBUTES | SYNCHRONIZE | FILE_READ_DATA | DELETE;
    let existing = open_relative(
        parent.as_raw_handle() as Handle,
        target,
        access,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        FILE_OPEN,
        FILE_NON_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT | FILE_OPEN_REPARSE_POINT,
        0,
    );
    if request.operation == Operation::Remove {
        let handle = existing.map_err(|error| {
            MutationError::Failed(format!("open delete target {target}: {error}"))
        })?;
        let (current, hash) =
            read_handle(&handle).map_err(|error| MutationError::Failed(error.to_string()))?;
        if !matches_fingerprint(&current, &hash, request.expected.as_ref()) {
            return Err(MutationError::Conflict);
        }
        return delete_handle(handle.as_raw_handle() as Handle)
            .map_err(|error| MutationError::Failed(error.to_string()));
    }
    match (&request.expected, existing) {
        (Some(expected), Ok(handle)) => {
            let (current, hash) =
                read_handle(&handle).map_err(|error| MutationError::Failed(error.to_string()))?;
            if !matches_fingerprint(&current, &hash, Some(expected)) {
                return Err(MutationError::Conflict);
            }
        }
        (Some(_), Err(error)) if error.kind() == io::ErrorKind::NotFound => {
            return Err(MutationError::Conflict)
        }
        (Some(_), Err(error)) => {
            return Err(MutationError::Failed(format!(
                "open replacement target {target}: {error}"
            )))
        }
        (None, Ok(_)) => return Err(MutationError::Conflict),
        (None, Err(error)) if error.kind() == io::ErrorKind::NotFound => {}
        (None, Err(error)) => {
            return Err(MutationError::Failed(format!(
                "check new target {target}: {error}"
            )))
        }
    }
    let temp_name = format!(".helion-tmp-{}-{}", std::process::id(), random_suffix());
    let temp = open_relative(
        parent.as_raw_handle() as Handle,
        &temp_name,
        FILE_WRITE_DATA | FILE_APPEND_DATA | FILE_READ_ATTRIBUTES | DELETE | SYNCHRONIZE,
        FILE_SHARE_READ,
        FILE_CREATE,
        FILE_NON_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT | FILE_OPEN_REPARSE_POINT,
        0x80,
    )
    .map_err(|error| MutationError::Failed(format!("create mutation temporary: {error}")))?;
    let raw = temp.into_raw_handle();
    let mut temp_file = unsafe { std::fs::File::from_raw_handle(raw) };
    if let Err(error) = temp_file
        .write_all(content)
        .and_then(|()| temp_file.sync_all())
    {
        delete_handle(temp_file.as_raw_handle() as Handle).ok();
        return Err(MutationError::Failed(format!(
            "write and sync mutation temporary: {error}"
        )));
    }
    let temp_handle = temp_file.as_raw_handle() as Handle;
    // Re-open and verify the target immediately before publication. The parent
    // handle keeps this operation inside the root even if an ancestor is swapped.
    if let Some(expected) = request.expected.as_ref() {
        let target = open_relative(
            parent.as_raw_handle() as Handle,
            target,
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            FILE_OPEN,
            FILE_NON_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT | FILE_OPEN_REPARSE_POINT,
            0,
        )
        .map_err(|error| MutationError::Failed(error.to_string()))?;
        let (current, hash) =
            read_handle(&target).map_err(|error| MutationError::Failed(error.to_string()))?;
        if !matches_fingerprint(&current, &hash, Some(expected)) {
            delete_handle(temp_handle).ok();
            return Err(MutationError::Conflict);
        }
    }
    if let Err(error) = rename_handle(temp_handle, target, request.expected.is_some()) {
        delete_handle(temp_handle).ok();
        return Err(MutationError::Failed(format!(
            "publish mutation temporary: {error}"
        )));
    }
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn apply(_request: &Request, _content: &[u8]) -> Result<(), MutationError> {
    Err(MutationError::Failed("unsupported platform".into()))
}

fn validate_relative_path(path: &str) -> Result<Vec<String>, MutationError> {
    let parsed = Path::new(path);
    let mut components = Vec::new();
    for component in parsed.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| MutationError::Failed("non-UTF-8 path component".into()))?;
                if name.contains(['\\', ':']) {
                    return Err(MutationError::Failed("invalid path component".into()));
                }
                components.push(name.to_owned());
            }
            _ => {
                return Err(MutationError::Failed(
                    "path must be relative and normalized".into(),
                ))
            }
        }
    }
    if components.is_empty() || components.join("/") != path {
        return Err(MutationError::Failed(
            "path must be relative and normalized".into(),
        ));
    }
    Ok(components)
}

#[cfg(unix)]
fn target_exists(parent: &std::os::fd::OwnedFd, name: &std::ffi::CString) -> io::Result<bool> {
    use std::os::fd::AsRawFd;
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    let result = unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            stat.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if result == 0 {
        Ok(true)
    } else {
        let error = io::Error::last_os_error();
        if error.kind() == io::ErrorKind::NotFound {
            Ok(false)
        } else {
            Err(error)
        }
    }
}

#[cfg(unix)]
fn read_target(
    parent: &std::os::fd::OwnedFd,
    name: &std::ffi::CString,
) -> io::Result<(libc::stat, String)> {
    use std::os::fd::{AsRawFd, FromRawFd};
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    let mut file = unsafe { std::fs::File::from_raw_fd(fd) };
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(file.as_raw_fd(), stat.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let stat = unsafe { stat.assume_init() };
    if stat.st_mode & libc::S_IFMT != libc::S_IFREG || stat.st_nlink != 1 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "target is not a single-link regular file",
        ));
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok((stat, hex_digest(&bytes)))
}

#[cfg(unix)]
fn matches_fingerprint(stat: &libc::stat, hash: &str, expected: Option<&Fingerprint>) -> bool {
    let Some(expected) = expected else {
        return false;
    };
    stat.st_size as u64 == expected.size
        && expected.content_hash == hash
        && expected
            .dev
            .as_deref()
            .is_none_or(|value| value == stat.st_dev.to_string())
        && expected
            .ino
            .as_deref()
            .is_none_or(|value| value == stat.st_ino.to_string())
}

fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn random_suffix() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    format!("{}-{nanos:x}", std::process::id())
}

#[cfg(test)]
mod tests {
    use super::{
        apply, hex_digest, validate_relative_path, Fingerprint, MutationError, Operation, Request,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temporary_root() -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("helion-mutation-{}-{nonce:x}", std::process::id()));
        fs::create_dir(&path).expect("create temp root");
        path
    }

    fn request(
        root: &std::path::Path,
        path: &str,
        operation: Operation,
        expected: Option<Fingerprint>,
        content: &[u8],
    ) -> Request {
        Request {
            root: root.to_path_buf(),
            path: path.into(),
            operation,
            expected,
            content_bytes: content.len(),
        }
    }

    #[test]
    fn rejects_absolute_and_parent_paths() {
        assert!(matches!(
            validate_relative_path("../escape"),
            Err(MutationError::Failed(_))
        ));
        assert!(matches!(
            validate_relative_path("/etc/passwd"),
            Err(MutationError::Failed(_))
        ));
        assert!(validate_relative_path("src/file.ts").is_ok());
    }

    #[test]
    fn creates_nested_files_and_never_replaces_a_concurrent_create() {
        let root = temporary_root();
        let create = request(&root, "nested/file.txt", Operation::Write, None, b"first");
        let created = apply(&create, b"first");
        assert!(created.is_ok(), "unexpected broker result: {created:?}");
        let collision = request(&root, "nested/file.txt", Operation::Write, None, b"second");
        assert!(matches!(
            apply(&collision, b"second"),
            Err(MutationError::Conflict)
        ));
        assert_eq!(
            fs::read(root.join("nested/file.txt")).expect("read file"),
            b"first"
        );
        fs::remove_dir_all(root).expect("remove temp root");
    }

    #[test]
    fn rejects_a_changed_file_and_preserves_the_external_content() {
        let root = temporary_root();
        let target = root.join("changed.txt");
        fs::write(&target, b"before").expect("write initial file");
        let expected = Fingerprint {
            size: 6,
            dev: None,
            ino: None,
            content_hash: hex_digest(b"before"),
        };
        fs::write(&target, b"external").expect("write external update");
        let replace = request(
            &root,
            "changed.txt",
            Operation::Write,
            Some(expected),
            b"helion",
        );
        assert!(matches!(
            apply(&replace, b"helion"),
            Err(MutationError::Conflict)
        ));
        assert_eq!(fs::read(&target).expect("read file"), b"external");
        fs::remove_dir_all(root).expect("remove temp root");
    }

    #[test]
    fn replaces_and_removes_only_the_expected_version() {
        let root = temporary_root();
        let target = root.join("replace.txt");
        fs::write(&target, b"before").expect("write initial file");
        let expected = Fingerprint {
            size: 6,
            dev: None,
            ino: None,
            content_hash: hex_digest(b"before"),
        };
        let replace = request(
            &root,
            "replace.txt",
            Operation::Write,
            Some(expected),
            b"after",
        );
        assert!(apply(&replace, b"after").is_ok());
        assert_eq!(fs::read(&target).expect("read replacement"), b"after");
        let expected = Fingerprint {
            size: 5,
            dev: None,
            ino: None,
            content_hash: hex_digest(b"after"),
        };
        let remove = request(&root, "replace.txt", Operation::Remove, Some(expected), b"");
        assert!(apply(&remove, b"").is_ok());
        assert!(!target.exists());
        fs::remove_dir_all(root).expect("remove temp root");
    }
}
