// Windows sandbox helper.
//
// The TypeScript runtime cannot create a Job Object, so this small helper
// does it and then runs the requested command inside.
//
// What it provides
// ---------------
//
// **Job Object containment.** The child is created suspended, assigned to a
// job, and only then resumed. The job carries:
//
//   * `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` — when the helper exits, every
//     process still in the job is killed. A backgrounded grandchild cannot
//     outlive the run.
//   * `JOB_OBJECT_LIMIT_ACTIVE_PROCESS` — a process bomb inside the sandbox
//     hits a wall instead of taking the machine down.
//   * process and job memory limits.
//
//   `JOB_OBJECT_LIMIT_BREAKAWAY_OK` is deliberately *not* set, so a process in
//   the job cannot create a child that escapes it. This is what makes the
//   sandbox *contain* the process tree rather than merely supervise it.
//
// Filesystem and network boundaries
// ---------------------------------
//
// Every normal launch creates a workspace-scoped AppContainer profile, grants
// it workspace access, and requests network capability only when policy
// allows it. Workspace setup skips reparse points and rejects hard-linked
// files before ACL changes so grants cannot expose a pre-existing outside
// alias. The helper probes profile setup before the runtime advertises shell
// support; launch failures remain closed.
//
// A reduced-privilege token was also attempted and removed: starting a
// process with a restricted token needs `CreateProcessWithTokenW` (which
// faults with a restricted token) or `CreateProcessAsUserW` (which needs
// `SE_ASSIGNPRIMARYTOKEN_NAME`, not granted to standard users). Neither is
// usable here, and a helper that faults is worse than one that does not
// pretend.
//
// Windows capability reporting includes AppContainer filesystem/network
// enforcement only after the profile probe succeeds. The Job Object also
// contains the process tree and applies process/memory limits.
//
// Exit codes
// ----------
//
//   0..=255  the child's own exit code
//   70       the sandbox could not be created (the command did not run)
//   71       the helper was invoked incorrectly
//
// The child's exit code is a full u32 on Windows, so it is passed through
// unchanged rather than truncated to a byte.

use std::env;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::ExitCode;

#[cfg(windows)]
#[path = "appcontainer.rs"]
mod appcontainer;

mod mutation;

/// Quote one argument for the Windows command line.
///
/// The helper launches a *shell command*, and the shell on Windows is
/// `cmd.exe`, whose quoting is not the C runtime's. `cmd /s /c "..."` strips
/// the first and the last quote of the command string and leaves the rest
/// alone, so a nested command loses exactly one level of quoting per level
/// of nesting. The arguments are therefore quoted plainly: escaping an
/// inner quote (the C runtime's `\"`, or `cmd`'s `""`) would *add* a level
/// instead of unwinding one, and the nested command would receive a stray
/// quote and a stray backslash.
///
/// The limitation this leaves: an argument that itself contains a quote is
/// not passed through literally.
#[allow(dead_code)] // only the Windows implementation uses it
fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '\n']) {
        return arg.to_string();
    }
    format!("\"{}\"", arg)
}

#[cfg(windows)]
mod imp {
    use super::*;
    use crate::appcontainer;
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    type BOOL = i32;
    type DWORD = u32;
    type HANDLE = *mut c_void;
    type LPVOID = *mut c_void;
    type LPCWSTR = *const u16;
    type LPWSTR = *mut u16;

    const CREATE_SUSPENDED: DWORD = 0x0000_0004;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: DWORD = 0x0000_2000;
    const JOB_OBJECT_LIMIT_ACTIVE_PROCESS: DWORD = 0x0000_0008;
    const JOB_OBJECT_LIMIT_PROCESS_MEMORY: DWORD = 0x0000_0100;
    const JOB_OBJECT_LIMIT_JOB_MEMORY: DWORD = 0x0000_0200;
    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: DWORD = 9;
    const INFINITE: DWORD = 0xFFFF_FFFF;
    const WAIT_OBJECT_0: DWORD = 0;

    /// The maximum number of processes in the job.
    const MAX_JOB_PROCESSES: DWORD = 64;
    /// Per-process memory ceiling: 2 GiB.
    const MAX_PROCESS_MEMORY: usize = 2 * 1024 * 1024 * 1024;
    /// Whole-job memory ceiling: 4 GiB.
    const MAX_JOB_MEMORY: usize = 4 * 1024 * 1024 * 1024;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    #[allow(non_snake_case, non_camel_case_types)]
    struct IoCounter {
        ReadOperationCount: u64,
        WriteOperationCount: u64,
        OtherOperationCount: u64,
        ReadTransferCount: u64,
        WriteTransferCount: u64,
        OtherTransferCount: u64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    #[allow(non_snake_case, non_camel_case_types)]
    struct BasicLimitInformation {
        PerProcessUserTimeLimit: i64,
        PerJobUserTimeLimit: i64,
        LimitFlags: DWORD,
        MinimumWorkingSetSize: usize,
        MaximumWorkingSetSize: usize,
        ActiveProcessLimit: DWORD,
        Affinity: usize,
        PriorityClass: DWORD,
        SchedulingClass: DWORD,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    #[allow(non_snake_case, non_camel_case_types)]
    struct ExtendedLimitInformation {
        BasicLimitInformation: BasicLimitInformation,
        IoInfo: IoCounter,
        ProcessMemoryLimit: usize,
        JobMemoryLimit: usize,
        PeakProcessMemoryUsed: usize,
        PeakJobMemoryUsed: usize,
    }

    #[repr(C)]
    #[allow(non_snake_case, non_camel_case_types)]
    struct ProcessInformation {
        dwProcess: HANDLE,
        dwThread: HANDLE,
        dwProcessId: DWORD,
        dwThreadId: DWORD,
    }

    #[repr(C)]
    #[allow(non_snake_case, non_camel_case_types)]
    struct StartupInfoW {
        cb: DWORD,
        lpReserved: LPWSTR,
        lpDesktop: LPWSTR,
        lpTitle: LPWSTR,
        dwX: DWORD,
        dwY: DWORD,
        dwXSize: DWORD,
        dwYSize: DWORD,
        dwXCountChars: DWORD,
        dwYCountChars: DWORD,
        dwFillAttribute: DWORD,
        dwFlags: DWORD,
        wShowWindow: u16,
        cbReserved2: u16,
        lpReserved2: *mut u8,
        hStdInput: HANDLE,
        hStdOutput: HANDLE,
        hStdError: HANDLE,
    }

    #[repr(C)]
    #[allow(non_snake_case, non_camel_case_types)]
    struct StartupInfoExW {
        StartupInfo: StartupInfoW,
        lpAttributeList: *mut c_void,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lpJobAttributes: LPVOID, lpName: LPCWSTR) -> HANDLE;
        fn SetInformationJobObject(
            hJob: HANDLE,
            JobObjectInformationClass: DWORD,
            lpJobObjectInformation: LPVOID,
            cbJobObjectInformationLength: DWORD,
        ) -> BOOL;
        fn AssignProcessToJobObject(hJob: HANDLE, hProcess: HANDLE) -> BOOL;
        fn CreateProcessW(
            lpApplicationName: LPCWSTR,
            lpCommandLine: LPWSTR,
            lpProcessAttributes: LPVOID,
            lpThreadAttributes: LPVOID,
            bInheritHandles: BOOL,
            dwCreationFlags: DWORD,
            lpEnvironment: LPVOID,
            lpCurrentDirectory: LPCWSTR,
            lpStartupInfo: LPVOID,
            lpProcessInformation: LPVOID,
        ) -> BOOL;
        fn ResumeThread(hThread: HANDLE) -> DWORD;
        fn WaitForSingleObject(hHandle: HANDLE, dwMilliseconds: DWORD) -> DWORD;
        fn GetExitCodeProcess(hProcess: HANDLE, lpExitCode: *mut DWORD) -> BOOL;
        fn TerminateProcess(hProcess: HANDLE, uExitCode: DWORD) -> BOOL;
        fn CloseHandle(hObject: HANDLE) -> BOOL;
        fn GetLastError() -> DWORD;
    }

    pub struct Options {
        pub root: PathBuf,
        pub no_network: bool,
        pub appcontainer: bool,
        pub command: Vec<OsString>,
    }

    pub fn run(opts: &Options) -> u32 {
        if let Err(reason) = validate_network_policy(opts.no_network, opts.appcontainer) {
            eprintln!("helion-sandbox: {reason}");
            return 70;
        }
        let job = match create_job() {
            Ok(job) => job,
            Err(e) => {
                eprintln!("helion-sandbox: could not create the job object: {e}");
                return 70;
            }
        };
        match spawn_in_sandbox(opts, job) {
            Ok(code) => code,
            Err(e) => {
                eprintln!("helion-sandbox: could not start the command: {e}");
                70
            }
        }
    }

    fn create_job() -> Result<HANDLE, String> {
        let job = unsafe { CreateJobObjectW(std::ptr::null_mut(), std::ptr::null()) };
        if job.is_null() {
            return Err(format!("CreateJobObjectW failed: {}", last_error()));
        }
        let mut info = ExtendedLimitInformation::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_JOB_MEMORY;
        info.BasicLimitInformation.ActiveProcessLimit = MAX_JOB_PROCESSES;
        info.ProcessMemoryLimit = MAX_PROCESS_MEMORY;
        info.JobMemoryLimit = MAX_JOB_MEMORY;
        let ok = unsafe {
            SetInformationJobObject(
                job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                &mut info as *mut _ as LPVOID,
                std::mem::size_of::<ExtendedLimitInformation>() as DWORD,
            )
        };
        if ok == 0 {
            let err = last_error();
            unsafe {
                let _ = CloseHandle(job);
            }
            return Err(format!("SetInformationJobObject failed: {err}"));
        }
        Ok(job)
    }

    fn spawn_in_sandbox(opts: &Options, job: HANDLE) -> Result<u32, String> {
        let mut command_line = build_command_line(&opts.command);
        let mut attributes = if opts.appcontainer {
            Some(appcontainer::AppContainerAttributes::new(
                &opts.root,
                !opts.no_network,
            )?)
        } else {
            None
        };
        let mut pi: ProcessInformation = unsafe { std::mem::zeroed() };

        // The command runs in the project root, so a relative path in the
        // command means what the caller meant.
        let cwd = wide(&opts.root.to_string_lossy());
        let mut si: StartupInfoW = unsafe { std::mem::zeroed() };
        let mut si_ex: StartupInfoExW = unsafe { std::mem::zeroed() };
        let (startup_info, creation_flags) = if let Some(attrs) = attributes.as_mut() {
            si_ex.StartupInfo.cb = std::mem::size_of::<StartupInfoExW>() as DWORD;
            si_ex.lpAttributeList = attrs.attribute_list();
            (
                (&mut si_ex as *mut StartupInfoExW).cast::<c_void>(),
                CREATE_SUSPENDED | 0x0008_0000,
            )
        } else {
            si.cb = std::mem::size_of::<StartupInfoW>() as DWORD;
            (
                (&mut si as *mut StartupInfoW).cast::<c_void>(),
                CREATE_SUSPENDED,
            )
        };
        let ok = unsafe {
            CreateProcessW(
                std::ptr::null(),
                command_line.as_mut_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
                creation_flags,
                std::ptr::null_mut(),
                cwd.as_ptr(),
                startup_info,
                &mut pi as *mut _ as LPVOID,
            )
        };
        drop(attributes);
        if ok == 0 {
            let err = last_error();
            unsafe {
                close(&pi.dwThread);
                close(&pi.dwProcess);
                let _ = CloseHandle(job);
            }
            return Err(format!("CreateProcessW failed: {err}"));
        }

        // The child must be in the job before it can create children of its
        // own — that is what makes the job contain the whole tree.
        let assigned = unsafe { AssignProcessToJobObject(job, pi.dwProcess) };
        if assigned == 0 {
            let err = last_error();
            unsafe {
                let _ = TerminateProcess(pi.dwProcess, 70);
                close(&pi.dwThread);
                close(&pi.dwProcess);
                let _ = CloseHandle(job);
            }
            return Err(format!("AssignProcessToJobObject failed: {err}"));
        }

        let resumed = unsafe { ResumeThread(pi.dwThread) };
        let resume_error = if resumed == u32::MAX { last_error() } else { 0 };
        if let Err(error) = resume_thread_result(resumed, resume_error) {
            unsafe {
                let _ = TerminateProcess(pi.dwProcess, 70);
                close(&pi.dwThread);
                close(&pi.dwProcess);
                let _ = CloseHandle(job);
            }
            return Err(error);
        }
        let waited = unsafe { WaitForSingleObject(pi.dwProcess, INFINITE) };
        if waited != WAIT_OBJECT_0 {
            let err = last_error();
            unsafe {
                let _ = TerminateProcess(pi.dwProcess, 70);
                close(&pi.dwThread);
                close(&pi.dwProcess);
                let _ = CloseHandle(job);
            }
            return Err(format!("WaitForSingleObject failed: {err}"));
        }
        let mut exit_code: DWORD = 0;
        let queried = unsafe { GetExitCodeProcess(pi.dwProcess, &mut exit_code) };
        let query_error = if queried == 0 { last_error() } else { 0 };
        let exit_code = match process_exit_code_result(queried, exit_code, query_error) {
            Ok(code) => code,
            Err(error) => {
                unsafe {
                    close(&pi.dwThread);
                    close(&pi.dwProcess);
                    let _ = CloseHandle(job);
                }
                return Err(error);
            }
        };
        unsafe {
            close(&pi.dwThread);
            close(&pi.dwProcess);
        }
        // Closing the job kills anything the child left behind.
        unsafe {
            let _ = CloseHandle(job);
        }
        Ok(exit_code)
    }

    fn resume_thread_result(resumed: DWORD, error: DWORD) -> Result<(), String> {
        if resumed == u32::MAX {
            Err(format!("ResumeThread failed: {error}"))
        } else {
            Ok(())
        }
    }

    fn process_exit_code_result(
        succeeded: BOOL,
        exit_code: DWORD,
        error: DWORD,
    ) -> Result<DWORD, String> {
        if succeeded == 0 {
            Err(format!("GetExitCodeProcess failed: {error}"))
        } else {
            Ok(exit_code)
        }
    }

    unsafe fn close(handle: &HANDLE) {
        if !handle.is_null() {
            let _ = CloseHandle(*handle);
        }
    }

    fn last_error() -> DWORD {
        unsafe { GetLastError() }
    }

    fn quote_arg_wide(arg: &OsString) -> Vec<u16> {
        let units: Vec<u16> = arg.encode_wide().collect();
        let needs_quotes =
            units.is_empty() || units.iter().any(|unit| matches!(*unit, 9..=13 | 32));
        if !needs_quotes {
            return units;
        }
        let mut quoted = Vec::with_capacity(units.len() + 2);
        quoted.push(b'"' as u16);
        quoted.extend(units);
        quoted.push(b'"' as u16);
        quoted
    }

    fn build_command_line(command: &[OsString]) -> Vec<u16> {
        // Quote whitespace-delimited arguments for the `cmd.exe /s /c`
        // command line without changing their native UTF-16 contents.
        let mut wide = Vec::new();
        for (i, part) in command.iter().enumerate() {
            if i > 0 {
                wide.push(b' ' as u16);
            }
            wide.extend(quote_arg_wide(part));
        }
        wide.push(0);
        wide
    }

    /// A NUL-terminated wide string.
    fn wide(s: &str) -> Vec<u16> {
        let mut out: Vec<u16> = OsString::from(s).encode_wide().collect();
        out.push(0);
        out
    }

    #[cfg(test)]
    mod result_tests {
        use super::{process_exit_code_result, resume_thread_result};

        #[test]
        fn failed_resume_is_reported_instead_of_waiting_on_a_suspended_child() {
            assert_eq!(
                resume_thread_result(u32::MAX, 5),
                Err("ResumeThread failed: 5".into())
            );
            assert_eq!(resume_thread_result(1, 0), Ok(()));
        }

        #[test]
        fn failed_exit_code_query_cannot_be_reported_as_success() {
            assert_eq!(
                process_exit_code_result(0, 0, 6),
                Err("GetExitCodeProcess failed: 6".into())
            );
            assert_eq!(process_exit_code_result(1, 23, 0), Ok(23));
        }
    }

    #[cfg(windows)]
    #[test]
    fn command_line_preserves_unpaired_utf16_units() {
        use std::os::windows::ffi::OsStringExt;

        let argument = OsString::from_wide(&[0xD800]);
        let command_line = build_command_line(&[argument]);
        assert!(command_line.contains(&0xD800));
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub struct Options {
        pub root: PathBuf,
        pub no_network: bool,
        pub appcontainer: bool,
        pub command: Vec<OsString>,
    }

    pub fn run(_opts: &Options) -> u32 {
        eprintln!("helion-sandbox: this helper only runs on Windows");
        70
    }
}

/// The parsed invocation.
pub struct Invocation {
    pub root: PathBuf,
    pub no_network: bool,
    pub appcontainer: bool,
    pub command: Vec<OsString>,
}

fn validate_network_policy(no_network: bool, appcontainer: bool) -> Result<(), &'static str> {
    if no_network && !appcontainer {
        Err("Windows Job Object cannot isolate network access; refusing to launch")
    } else {
        Ok(())
    }
}

fn run_with_network_policy(
    no_network: bool,
    appcontainer: bool,
    launch: impl FnOnce() -> u32,
) -> u32 {
    match validate_network_policy(no_network, appcontainer) {
        Ok(()) => launch(),
        Err(reason) => {
            eprintln!("helion-sandbox: {reason}");
            70
        }
    }
}

/// Parse the helper's arguments.
///
/// `--root <dir>` sets the project root; `--appcontainer` selects AppContainer
/// isolation; `--no-network` denies network access; everything after `--` is
/// the command to run.
fn parse_args(args: &[OsString]) -> Result<Invocation, String> {
    let mut root = PathBuf::from(".");
    let mut no_network = true;
    let mut appcontainer = false;
    let mut command: Vec<OsString> = Vec::new();
    let mut i = 0usize;
    while i < args.len() {
        let a = args[i].to_string_lossy().to_string();
        if a == "--root" && i + 1 < args.len() {
            root = PathBuf::from(&args[i + 1]);
            i += 2;
            continue;
        }
        if a == "--no-network" {
            no_network = true;
            i += 1;
            continue;
        }
        if a == "--allow-network" {
            no_network = false;
            i += 1;
            continue;
        }
        if a == "--appcontainer" {
            appcontainer = true;
            i += 1;
            continue;
        }
        if a == "--" {
            command = args[i + 1..].to_vec();
            break;
        }
        // Anything else starts the command.
        command = args[i..].to_vec();
        break;
    }
    if command.is_empty() {
        return Err("no command to run".to_string());
    }
    Ok(Invocation {
        root,
        no_network,
        appcontainer,
        command,
    })
}

fn main() -> ExitCode {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--mutate-stdio") {
        return match mutation::run_stdio() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("helion-sandbox: mutation broker failed: {error}");
                ExitCode::from(72u8)
            }
        };
    }
    #[cfg(windows)]
    if !args.is_empty() && args[0] == "--probe-appcontainer" {
        let allow_network = args.len() == 2 && args[1] == "--allow-network";
        if args.len() > 2 || (args.len() == 2 && !allow_network) {
            eprintln!("helion-sandbox: invalid AppContainer probe arguments");
            return ExitCode::from(71u8);
        }
        return match appcontainer::probe_profile_support(allow_network) {
            Ok(()) => ExitCode::SUCCESS,
            Err(reason) => {
                eprintln!("helion-sandbox: {reason}");
                ExitCode::from(70u8)
            }
        };
    }
    let invocation = match parse_args(&args) {
        Ok(invocation) => invocation,
        Err(reason) => {
            eprintln!("helion-sandbox: {reason}");
            eprintln!("usage: helion-sandbox --root <dir> [--appcontainer] [--no-network|--allow-network] -- <command> [args...]");
            return ExitCode::from(71u8);
        }
    };
    let opts = imp::Options {
        root: invocation.root,
        no_network: invocation.no_network,
        appcontainer: invocation.appcontainer,
        command: invocation.command,
    };
    let code = run_with_network_policy(opts.no_network, opts.appcontainer, || imp::run(&opts));
    // The child's exit code is a u32: truncating it to a u8 would turn an
    // exit code of 256 into 0 — a failure reported as a success.
    if code > 255 {
        std::process::exit(code as i32);
    }
    ExitCode::from(code as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    #[test]
    fn parses_the_root_the_command_and_the_separator() {
        let invocation = parse_args(&args(&[
            "--root",
            "/tmp/project",
            "--",
            "cmd.exe",
            "/c",
            "echo hi",
        ]))
        .expect("parsed");
        assert_eq!(invocation.root, PathBuf::from("/tmp/project"));
        assert!(invocation.no_network);
        assert_eq!(invocation.command.len(), 3);
        assert_eq!(invocation.command[0], OsString::from("cmd.exe"));
    }

    #[test]
    fn parses_the_no_network_flag() {
        let invocation = parse_args(&args(&["--no-network", "--", "echo", "hi"])).expect("parsed");
        assert!(invocation.no_network);
        assert!(!invocation.appcontainer);
        assert_eq!(invocation.command.len(), 2);
        assert_eq!(
            validate_network_policy(invocation.no_network, invocation.appcontainer),
            Err("Windows Job Object cannot isolate network access; refusing to launch")
        );
    }

    #[test]
    fn parses_explicit_network_allowance_and_appcontainer_mode() {
        let invocation = parse_args(&args(&[
            "--appcontainer",
            "--allow-network",
            "--",
            "echo",
            "hi",
        ]))
        .expect("parsed");
        assert!(invocation.appcontainer);
        assert!(!invocation.no_network);
        assert_eq!(
            validate_network_policy(invocation.no_network, invocation.appcontainer),
            Ok(())
        );
    }

    #[test]
    fn a_network_permitted_request_does_not_require_network_isolation() {
        assert_eq!(validate_network_policy(false, false), Ok(()));
    }

    #[test]
    fn unsupported_no_network_policy_does_not_launch_the_command() {
        let mut launched = false;
        let code = run_with_network_policy(true, false, || {
            launched = true;
            0
        });
        assert_eq!(code, 70);
        assert!(!launched);
    }

    #[test]
    fn permitted_network_policy_launches_the_command() {
        let code = run_with_network_policy(false, false, || 23);
        assert_eq!(code, 23);
    }

    #[test]
    fn appcontainer_accepts_a_network_deny_request() {
        assert_eq!(validate_network_policy(true, true), Ok(()));
    }

    #[test]
    fn a_command_without_the_separator_still_parses() {
        let invocation = parse_args(&args(&["echo", "hi"])).expect("parsed");
        assert_eq!(invocation.command.len(), 2);
    }

    #[test]
    fn an_empty_command_is_rejected() {
        assert!(parse_args(&args(&[])).is_err());
        assert!(parse_args(&args(&["--root", "/tmp"])).is_err());
        assert!(parse_args(&args(&["--"])).is_err());
    }
}

#[cfg(test)]
mod quoting_tests {
    use super::quote_arg as quote_arg_for_test;

    #[test]
    fn a_plain_argument_is_not_quoted() {
        assert_eq!(quote_arg_for_test("hello"), "hello");
    }

    #[test]
    fn an_argument_with_a_space_is_quoted() {
        assert_eq!(quote_arg_for_test("hello world"), "\"hello world\"");
    }

    #[test]
    fn a_trailing_backslash_is_not_escaped() {
        // `cmd.exe` has no backslash-escape rule: a trailing backslash is
        // literal.
        assert_eq!(quote_arg_for_test("dir\\"), "dir\\");
    }

    #[test]
    fn an_embedded_quote_is_left_alone() {
        // `cmd /s` unwinds one level of quoting per level of nesting, so an
        // inner quote must not be escaped: escaping would add a level
        // instead of removing one.
        assert_eq!(quote_arg_for_test("say \"hi\""), "\"say \"hi\"\"");
    }
}
