use std::fs;
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr::{null, null_mut};
use std::time::{SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, LocalFree, ERROR_ALREADY_EXISTS, HANDLE,
};
use windows_sys::Win32::Security::Authorization::{
    GetSecurityInfo, SetEntriesInAclW, SetSecurityInfo, EXPLICIT_ACCESS_W, GRANT_ACCESS,
    NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN, TRUSTEE_W,
};
use windows_sys::Win32::Security::Isolation::{
    CreateAppContainerProfile, DeleteAppContainerProfile, DeriveAppContainerSidFromAppContainerName,
};
use windows_sys::Win32::Security::{
    DeriveCapabilitySidsFromName, FreeSid, DACL_SECURITY_INFORMATION, SECURITY_CAPABILITIES,
    SID_AND_ATTRIBUTES,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FileAttributeTagInfo, GetFileInformationByHandle, GetFileInformationByHandleEx,
    GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_DIRECTORY,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_TAG_INFO, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_GENERIC_EXECUTE, FILE_GENERIC_READ, FILE_GENERIC_WRITE,
    FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    READ_CONTROL, WRITE_DAC,
};
use windows_sys::Win32::System::SystemServices::SE_GROUP_ENABLED;
use windows_sys::Win32::System::Threading::{
    DeleteProcThreadAttributeList, InitializeProcThreadAttributeList, UpdateProcThreadAttribute,
    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
};

type PSID = *mut core::ffi::c_void;
type AttributeList = *mut core::ffi::c_void;

const FILE_ATTRIBUTE_TAG_INFO_CLASS_SIZE: u32 = size_of::<FILE_ATTRIBUTE_TAG_INFO>() as u32;
const APP_CONTAINER_ACCESS: u32 =
    FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE | FILE_READ_ATTRIBUTES;
const APP_CONTAINER_DIRECTORY_ACCESS: u32 = APP_CONTAINER_ACCESS | 0x40;

pub fn probe_profile_support(allow_network: bool) -> Result<(), String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("read clock for AppContainer probe: {error}"))?
        .as_nanos();
    let identity = wide(&format!("Helion-Probe-{}-{timestamp}", std::process::id()));
    let display_name = wide("Helion AppContainer capability probe");
    let description = wide("Temporary profile used to check AppContainer availability");
    let capability_sids = if allow_network {
        vec![derive_capability_sid("internetClient")?]
    } else {
        Vec::new()
    };
    let capabilities = capability_sids
        .iter()
        .map(|sid| SID_AND_ATTRIBUTES {
            Sid: *sid,
            Attributes: SE_GROUP_ENABLED as u32,
        })
        .collect::<Vec<_>>();
    let mut app_sid: PSID = null_mut();
    let mut hr = unsafe {
        CreateAppContainerProfile(
            identity.as_ptr(),
            display_name.as_ptr(),
            description.as_ptr(),
            if capabilities.is_empty() {
                null()
            } else {
                capabilities.as_ptr()
            },
            capabilities.len() as u32,
            &mut app_sid,
        )
    };
    if hr as u32 == (0x8007_0000 | ERROR_ALREADY_EXISTS) {
        hr = unsafe { DeriveAppContainerSidFromAppContainerName(identity.as_ptr(), &mut app_sid) };
    }
    if hr < 0 {
        free_sids(capability_sids);
        return Err(format!(
            "AppContainer profile probe failed: 0x{:08x}",
            hr as u32
        ));
    }
    free_sids(capability_sids);
    if app_sid.is_null() {
        unsafe { DeleteAppContainerProfile(identity.as_ptr()) };
        return Err("AppContainer profile probe returned a null SID".into());
    }
    unsafe { FreeSid(app_sid) };
    let deleted = unsafe { DeleteAppContainerProfile(identity.as_ptr()) };
    if deleted < 0 {
        return Err(format!(
            "DeleteAppContainerProfile(probe) failed: 0x{:08x}",
            deleted as u32
        ));
    }
    Ok(())
}

pub struct AppContainerAttributes {
    app_sid: PSID,
    capability_sids: Vec<PSID>,
    capabilities: Vec<SID_AND_ATTRIBUTES>,
    security_capabilities: Box<SECURITY_CAPABILITIES>,
    attribute_storage: Vec<usize>,
    attributes_initialized: bool,
}

impl AppContainerAttributes {
    pub fn new(root: &Path, allow_network: bool) -> Result<Self, String> {
        let root = root
            .canonicalize()
            .map_err(|error| format!("canonicalize AppContainer workspace: {error}"))?;
        let identity = app_container_name(&root, allow_network);
        let capability_sids = if allow_network {
            vec![derive_capability_sid("internetClient")?]
        } else {
            Vec::new()
        };
        let capabilities = capability_sids
            .iter()
            .map(|sid| SID_AND_ATTRIBUTES {
                Sid: *sid,
                Attributes: SE_GROUP_ENABLED as u32,
            })
            .collect::<Vec<_>>();
        let app_sid = match create_or_derive_profile(&identity, &capabilities) {
            Ok(app_sid) => app_sid,
            Err(error) => {
                free_sids(capability_sids);
                return Err(error);
            }
        };
        if let Err(error) = grant_workspace_access(&root, app_sid) {
            unsafe { FreeSid(app_sid) };
            free_sids(capability_sids);
            return Err(error);
        }
        let mut result = Self {
            app_sid,
            capability_sids,
            capabilities,
            security_capabilities: Box::new(SECURITY_CAPABILITIES::default()),
            attribute_storage: Vec::new(),
            attributes_initialized: false,
        };
        result.security_capabilities.AppContainerSid = result.app_sid;
        result.security_capabilities.Capabilities = if result.capabilities.is_empty() {
            null_mut()
        } else {
            result.capabilities.as_mut_ptr()
        };
        result.security_capabilities.CapabilityCount = result.capabilities.len() as u32;
        result.initialize_attributes()?;
        Ok(result)
    }

    pub fn attribute_list(&mut self) -> AttributeList {
        self.attribute_storage.as_mut_ptr().cast()
    }

    fn initialize_attributes(&mut self) -> Result<(), String> {
        let mut bytes = 0usize;
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut bytes);
        }
        if bytes == 0 {
            return Err(format!(
                "InitializeProcThreadAttributeList size query failed: {}",
                unsafe { GetLastError() }
            ));
        }
        self.attribute_storage = vec![0; bytes.div_ceil(size_of::<usize>())];
        let list = self.attribute_list();
        let initialized = unsafe { InitializeProcThreadAttributeList(list, 1, 0, &mut bytes) != 0 };
        if !initialized {
            return Err(format!(
                "InitializeProcThreadAttributeList failed: {}",
                unsafe { GetLastError() }
            ));
        }
        self.attributes_initialized = true;
        let updated = unsafe {
            UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
                (&*self.security_capabilities as *const SECURITY_CAPABILITIES).cast(),
                size_of::<SECURITY_CAPABILITIES>(),
                null_mut(),
                null(),
            ) != 0
        };
        if !updated {
            return Err(format!(
                "UpdateProcThreadAttribute(AppContainer) failed: {}",
                unsafe { GetLastError() }
            ));
        }
        Ok(())
    }
}

impl Drop for AppContainerAttributes {
    fn drop(&mut self) {
        if self.attributes_initialized {
            unsafe { DeleteProcThreadAttributeList(self.attribute_list()) };
        }
        free_sids(std::mem::take(&mut self.capability_sids));
        if !self.app_sid.is_null() {
            unsafe { FreeSid(self.app_sid) };
        }
    }
}

fn free_sids(sids: Vec<PSID>) {
    for sid in sids {
        if !sid.is_null() {
            unsafe { LocalFree(sid) };
        }
    }
}

fn create_or_derive_profile(
    name: &[u16],
    capabilities: &[SID_AND_ATTRIBUTES],
) -> Result<PSID, String> {
    let display_name = wide("Helion shell sandbox");
    let description = wide("Per-project Helion AppContainer");
    let mut app_sid: PSID = null_mut();
    let hr = unsafe {
        CreateAppContainerProfile(
            name.as_ptr(),
            display_name.as_ptr(),
            description.as_ptr(),
            if capabilities.is_empty() {
                null()
            } else {
                capabilities.as_ptr()
            },
            capabilities.len() as u32,
            &mut app_sid,
        )
    };
    if hr >= 0 {
        return Ok(app_sid);
    }
    if hr as u32 == (0x8007_0000 | ERROR_ALREADY_EXISTS) {
        return derive_profile_sid(name);
    }
    Err(format!(
        "CreateAppContainerProfile failed: 0x{:08x}",
        hr as u32
    ))
}

fn derive_profile_sid(name: &[u16]) -> Result<PSID, String> {
    let mut app_sid: PSID = null_mut();
    let derived = unsafe { DeriveAppContainerSidFromAppContainerName(name.as_ptr(), &mut app_sid) };
    if derived < 0 || app_sid.is_null() {
        return Err(format!(
            "DeriveAppContainerSidFromAppContainerName failed: 0x{:08x}",
            derived as u32
        ));
    }
    Ok(app_sid)
}

fn derive_capability_sid(name: &str) -> Result<PSID, String> {
    let name = wide(name);
    let mut group_sids: *mut PSID = null_mut();
    let mut group_count = 0u32;
    let mut capability_sids: *mut PSID = null_mut();
    let mut capability_count = 0u32;
    let ok = unsafe {
        DeriveCapabilitySidsFromName(
            name.as_ptr(),
            &mut group_sids,
            &mut group_count,
            &mut capability_sids,
            &mut capability_count,
        )
    };
    if ok == 0 || capability_count == 0 || capability_sids.is_null() {
        return Err(format!("DeriveCapabilitySidsFromName failed: {}", unsafe {
            GetLastError()
        }));
    }
    let sid = unsafe { *capability_sids };
    unsafe {
        for index in 0..group_count as usize {
            LocalFree(*group_sids.add(index));
        }
        LocalFree(group_sids.cast());
        for index in 1..capability_count as usize {
            LocalFree(*capability_sids.add(index));
        }
        LocalFree(capability_sids.cast());
    }
    Ok(sid)
}

fn grant_workspace_access(root: &Path, app_sid: PSID) -> Result<(), String> {
    let root_handle = open_security_handle(root)?;
    let root_final = final_path(root_handle)?;
    let root_info = file_attributes(root_handle)?;
    if root_info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || root_info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
    {
        unsafe { CloseHandle(root_handle) };
        return Err("AppContainer workspace must be a non-reparse directory".into());
    }
    let root_final = normalize_windows_path(&root_final);
    let paths = match preflight_workspace(root, root_handle, &root_final) {
        Ok(paths) => paths,
        Err(error) => {
            unsafe { CloseHandle(root_handle) };
            return Err(error);
        }
    };
    for path in paths {
        let handle = if path == root {
            root_handle
        } else {
            open_security_handle(&path)?
        };
        let final_name = final_path(handle)?;
        if !is_within(&root_final, &normalize_windows_path(&final_name)) {
            unsafe { CloseHandle(handle) };
            unsafe { CloseHandle(root_handle) };
            return Err(format!(
                "refusing to grant AppContainer access outside the workspace: {}",
                path.display()
            ));
        }
        let info = file_attributes(handle)?;
        if info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            unsafe { CloseHandle(handle) };
            continue;
        }
        if info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0 && file_link_count(handle)? > 1 {
            unsafe { CloseHandle(handle) };
            unsafe { CloseHandle(root_handle) };
            return Err(format!(
                "refusing AppContainer access to workspace hard link {}",
                path.display()
            ));
        }
        if let Err(error) = grant_handle_access(
            handle,
            app_sid,
            info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0,
        ) {
            unsafe { CloseHandle(handle) };
            if handle != root_handle {
                unsafe { CloseHandle(root_handle) };
            }
            return Err(error);
        }
        unsafe { CloseHandle(handle) };
    }
    Ok(())
}

fn preflight_workspace(
    root: &Path,
    root_handle: HANDLE,
    root_final: &str,
) -> Result<Vec<std::path::PathBuf>, String> {
    let mut paths = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(path) = pending.pop() {
        let handle = if path == root {
            root_handle
        } else {
            open_security_handle(&path)?
        };
        let result = (|| {
            let final_name = final_path(handle)?;
            if !is_within(root_final, &normalize_windows_path(&final_name)) {
                return Err(format!(
                    "refusing to grant AppContainer access outside the workspace: {}",
                    path.display()
                ));
            }
            let info = file_attributes(handle)?;
            if info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return Ok(None);
            }
            if info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0 {
                let link_count = file_link_count(handle)?;
                if link_count > 1 {
                    return Err(format!(
                        "refusing AppContainer access to workspace hard link {} ({} links)",
                        path.display(),
                        link_count
                    ));
                }
            } else {
                for entry in fs::read_dir(&path).map_err(|error| {
                    format!(
                        "enumerate AppContainer workspace {}: {error}",
                        path.display()
                    )
                })? {
                    let entry =
                        entry.map_err(|error| format!("enumerate workspace entry: {error}"))?;
                    pending.push(entry.path());
                }
            }
            Ok(Some(()))
        })();
        if path != root {
            unsafe { CloseHandle(handle) };
        }
        match result {
            Ok(Some(())) => paths.push(path),
            Ok(None) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(paths)
}

fn file_link_count(handle: HANDLE) -> Result<u32, String> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(handle, &mut info) } == 0 {
        return Err(format!(
            "GetFileInformationByHandle(workspace file): {}",
            unsafe { GetLastError() }
        ));
    }
    Ok(info.nNumberOfLinks)
}

fn grant_handle_access(handle: HANDLE, app_sid: PSID, is_directory: bool) -> Result<(), String> {
    let mut old_acl = null_mut();
    let mut security_descriptor = null_mut();
    let status = unsafe {
        GetSecurityInfo(
            handle,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            &mut old_acl,
            null_mut(),
            &mut security_descriptor,
        )
    };
    if status != 0 {
        return Err(format!("GetSecurityInfo(workspace): {status}"));
    }
    let mut entry = EXPLICIT_ACCESS_W::default();
    entry.grfAccessPermissions = if is_directory {
        APP_CONTAINER_DIRECTORY_ACCESS
    } else {
        APP_CONTAINER_ACCESS
    };
    entry.grfAccessMode = GRANT_ACCESS;
    entry.grfInheritance = if is_directory { 3 } else { 0 };
    entry.Trustee = TRUSTEE_W {
        pMultipleTrustee: null_mut(),
        MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
        TrusteeForm: TRUSTEE_IS_SID,
        TrusteeType: TRUSTEE_IS_UNKNOWN,
        ptstrName: app_sid.cast(),
    };
    let mut new_acl = null_mut();
    let status = unsafe { SetEntriesInAclW(1, &entry, old_acl, &mut new_acl) };
    unsafe { LocalFree(security_descriptor) };
    if status != 0 {
        return Err(format!("SetEntriesInAclW(workspace): {status}"));
    }
    let status = unsafe {
        SetSecurityInfo(
            handle,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            new_acl,
            null_mut(),
        )
    };
    unsafe { LocalFree(new_acl.cast()) };
    if status != 0 {
        return Err(format!("SetSecurityInfo(workspace): {status}"));
    }
    Ok(())
}

fn open_security_handle(path: &Path) -> Result<HANDLE, String> {
    let wide_path = wide_path(path)?;
    let handle = unsafe {
        CreateFileW(
            wide_path.as_ptr(),
            READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            null_mut(),
        )
    };
    if handle.is_null() || handle as isize == -1 {
        return Err(format!("open workspace security handle: {}", unsafe {
            GetLastError()
        }));
    }
    Ok(handle)
}

fn file_attributes(handle: HANDLE) -> Result<FILE_ATTRIBUTE_TAG_INFO, String> {
    let mut info = FILE_ATTRIBUTE_TAG_INFO::default();
    let ok = unsafe {
        GetFileInformationByHandleEx(
            handle,
            FileAttributeTagInfo,
            (&mut info as *mut FILE_ATTRIBUTE_TAG_INFO).cast(),
            FILE_ATTRIBUTE_TAG_INFO_CLASS_SIZE,
        )
    };
    if ok == 0 {
        Err(format!("GetFileInformationByHandleEx: {}", unsafe {
            GetLastError()
        }))
    } else {
        Ok(info)
    }
}

fn final_path(handle: HANDLE) -> Result<String, String> {
    let mut buffer = vec![0u16; 32768];
    let length =
        unsafe { GetFinalPathNameByHandleW(handle, buffer.as_mut_ptr(), buffer.len() as u32, 0) };
    if length == 0 || length >= buffer.len() as u32 {
        return Err(format!("GetFinalPathNameByHandleW: {}", unsafe {
            GetLastError()
        }));
    }
    String::from_utf16(&buffer[..length as usize])
        .map_err(|error| format!("decode final workspace path: {error}"))
}

fn is_within(root: &str, path: &str) -> bool {
    path.eq_ignore_ascii_case(root)
        || path
            .strip_prefix(root)
            .is_some_and(|tail| tail.starts_with('\\') || tail.starts_with('/'))
}

fn normalize_windows_path(path: &str) -> String {
    let normalized = path.trim_end_matches(['\\', '/']);
    normalized.to_string()
}

fn app_container_name(root: &Path, allow_network: bool) -> Vec<u16> {
    let mut hasher = Sha256::new();
    for unit in root.as_os_str().encode_wide() {
        hasher.update(unit.to_le_bytes());
    }
    hasher.update([u8::from(allow_network)]);
    let digest = hasher.finalize();
    let suffix = digest[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let name = format!("Helion-{suffix}");
    wide(&name)
}

fn wide(value: &str) -> Vec<u16> {
    let mut output = value.encode_utf16().collect::<Vec<_>>();
    output.push(0);
    output
}

fn wide_path(path: &Path) -> Result<Vec<u16>, String> {
    let mut output = path.as_os_str().encode_wide().collect::<Vec<_>>();
    if output.contains(&0) {
        return Err(format!("workspace path contains a NUL: {}", path.display()));
    }
    output.push(0);
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_preflight_rejects_an_outside_hard_link_alias() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let parent = std::env::temp_dir().join(format!(
            "helion-hardlink-preflight-{}-{nonce}",
            std::process::id()
        ));
        let root = parent.join("workspace");
        let outside = parent.join("outside.txt");
        fs::create_dir_all(&root).expect("create workspace");
        fs::write(&outside, "outside data").expect("write outside file");
        fs::hard_link(&outside, root.join("alias.txt")).expect("link outside file into workspace");

        let root_handle = open_security_handle(&root).expect("open workspace handle");
        let root_final =
            normalize_windows_path(&final_path(root_handle).expect("resolve workspace"));
        let result = preflight_workspace(&root, root_handle, &root_final);
        unsafe { CloseHandle(root_handle) };

        let error = result.expect_err("outside hard-link alias must be refused");
        assert!(
            error.contains("hard link") || error.contains("outside the workspace"),
            "unexpected preflight rejection: {error}"
        );
        fs::remove_dir_all(&parent).expect("remove preflight fixture");
    }

    #[test]
    fn file_link_count_detects_hard_link_aliases() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let directory =
            std::env::temp_dir().join(format!("helion-hardlink-{}-{nonce}", std::process::id()));
        fs::create_dir(&directory).expect("create test directory");
        let file = directory.join("inside.txt");
        let alias = directory.join("outside.txt");
        fs::write(&file, "hard-linked data").expect("write test file");

        let handle = open_security_handle(&file).expect("open file handle");
        assert_eq!(file_link_count(handle).expect("single-link count"), 1);
        unsafe { CloseHandle(handle) };

        fs::hard_link(&file, &alias).expect("create hard link");
        let handle = open_security_handle(&file).expect("reopen linked file");
        assert_eq!(file_link_count(handle).expect("hard-link count"), 2);
        unsafe { CloseHandle(handle) };
        fs::remove_dir_all(&directory).expect("remove test directory");
    }
}
