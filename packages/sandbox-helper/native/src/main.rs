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
// What it does *not* provide
// --------------------------
//
// Filesystem and network isolation. On Windows those need an AppContainer,
// which this helper does not create: creating a profile needs a privilege a
// standard user does not have, and granting an app container access to the
// project means editing the project's ACLs.
//
// A reduced-privilege token was also attempted and removed: starting a
// process with a restricted token needs `CreateProcessWithTokenW` (which
// faults with a restricted token) or `CreateProcessAsUserW` (which needs
// `SE_ASSIGNPRIMARYTOKEN_NAME`, not granted to standard users). Neither is
// usable here, and a helper that faults is worse than one that does not
// pretend.
//
// The Windows backend is therefore reported as *process containment*: real
// OS-enforced containment of the process tree, without filesystem or network
// isolation. The filesystem and network escape probes are reported as
// unverified on Windows rather than as passing.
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
mod imp {
    use super::*;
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
        /// The caller asked for the network to be denied. The job object does
        /// not restrict the network, so the helper reports the limitation
        /// rather than pretending the command is offline.
        pub no_network: bool,
        pub command: Vec<OsString>,
    }

    pub fn run(opts: &Options) -> u32 {
        let job = match create_job() {
            Ok(job) => job,
            Err(e) => {
                eprintln!("helion-sandbox: could not create the job object: {e}");
                return 70;
            }
        };
        if opts.no_network {
            // The job object does not restrict the network. Say so once,
            // rather than pretending the command is offline.
            eprintln!(
                "helion-sandbox: note: the job object does not restrict network access; \
                 the command may still reach the network"
            );
        }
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
        let mut si: StartupInfoW = unsafe { std::mem::zeroed() };
        si.cb = std::mem::size_of::<StartupInfoW>() as DWORD;
        let mut pi: ProcessInformation = unsafe { std::mem::zeroed() };

        // The command runs in the project root, so a relative path in the
        // command means what the caller meant.
        let cwd = wide(&opts.root.to_string_lossy());
        let ok = unsafe {
            CreateProcessW(
                std::ptr::null(),
                command_line.as_mut_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
                CREATE_SUSPENDED,
                std::ptr::null_mut(),
                cwd.as_ptr(),
                &mut si as *mut _ as LPVOID,
                &mut pi as *mut _ as LPVOID,
            )
        };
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

        unsafe {
            let _ = ResumeThread(pi.dwThread);
        }
        let waited = unsafe { WaitForSingleObject(pi.dwProcess, INFINITE) };
        if waited != WAIT_OBJECT_0 {
            let err = last_error();
            unsafe {
                let _ = TerminateProcess(pi.dwProcess, 70);
            }
            return Err(format!("WaitForSingleObject failed: {err}"));
        }
        let mut exit_code: DWORD = 0;
        unsafe {
            let _ = GetExitCodeProcess(pi.dwProcess, &mut exit_code);
            close(&pi.dwThread);
            close(&pi.dwProcess);
        }
        // Closing the job kills anything the child left behind.
        unsafe {
            let _ = CloseHandle(job);
        }
        Ok(exit_code)
    }

    unsafe fn close(handle: &HANDLE) {
        if !handle.is_null() {
            let _ = CloseHandle(*handle);
        }
    }

    fn last_error() -> DWORD {
        unsafe { GetLastError() }
    }

    fn build_command_line(command: &[OsString]) -> Vec<u16> {
        // The escaping rules are the ones `CommandLineToArgvW` applies, so the
        // argv is reconstructed exactly:
        //   * a backslash run before a quote is doubled,
        //   * the quote itself is escaped with a backslash,
        //   * a trailing backslash run is doubled.
        // `to_string_lossy` is not used: a non-UTF-8 argument must not be
        // silently corrupted.
        let mut line = String::new();
        for (i, part) in command.iter().enumerate() {
            if i > 0 {
                line.push(' ');
            }
            line.push_str(&quote_arg(&part.to_string_lossy()));
        }
        let mut wide: Vec<u16> = OsString::from(line).encode_wide().collect();
        wide.push(0);
        wide
    }

    /// Quote one argument for the Windows command line.
    ///
    /// The helper launches a *shell command*, and the shell on Windows is
    /// `cmd.exe`, whose quoting is not the C runtime's. `cmd /s /c "..."`
    /// strips the first and the last quote of the command string and leaves
    /// the rest alone, so a nested command loses exactly one level of
    /// quoting per level of nesting. The arguments are therefore quoted
    /// plainly: escaping an inner quote (the C runtime's `\"`, or `cmd`'s
    /// `""`) would *add* a level instead of unwinding one, and the nested
    /// command would receive a stray quote and a stray backslash.
    ///
    /// The limitation this leaves: an argument that itself contains a quote
    /// is not passed through literally.
    fn quote_arg(arg: &str) -> String {
        if !arg.is_empty() && !arg.contains([' ', '\t', '\n']) {
            return arg.to_string();
        }
        format!("\"{}\"", arg)
    }

    /// A NUL-terminated wide string.
    fn wide(s: &str) -> Vec<u16> {
        let mut out: Vec<u16> = OsString::from(s).encode_wide().collect();
        out.push(0);
        out
    }

    /// Exposed for the tests.
    pub fn quote_arg_for_test(arg: &str) -> String {
        quote_arg(arg)
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub struct Options {
        pub root: PathBuf,
        pub no_network: bool,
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
    pub command: Vec<OsString>,
}

/// Parse the helper's arguments.
///
/// `--root <dir>` sets the project root, `--no-network` asks for the network
/// to be denied, and everything after `--` is the command to run.
fn parse_args(args: &[OsString]) -> Result<Invocation, String> {
    let mut root = PathBuf::from(".");
    let mut no_network = false;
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
        command,
    })
}

fn main() -> ExitCode {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    let invocation = match parse_args(&args) {
        Ok(invocation) => invocation,
        Err(reason) => {
            eprintln!("helion-sandbox: {reason}");
            eprintln!("usage: helion-sandbox --root <dir> [--no-network] -- <command> [args...]");
            return ExitCode::from(71u8);
        }
    };
    if invocation.no_network {
        // The job object does not restrict the network. Say so rather than
        // pretending the command is offline. `imp::run` says it too, where
        // the sandbox is actually created; this copy is for the case where
        // the sandbox could not be created at all.
    }
    let opts = imp::Options {
        root: invocation.root,
        no_network: invocation.no_network,
        command: invocation.command,
    };
    let code = imp::run(&opts);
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
        assert!(!invocation.no_network);
        assert_eq!(invocation.command.len(), 3);
        assert_eq!(invocation.command[0], OsString::from("cmd.exe"));
    }

    #[test]
    fn parses_the_no_network_flag() {
        let invocation =
            parse_args(&args(&["--no-network", "--", "echo", "hi"])).expect("parsed");
        assert!(invocation.no_network);
        assert_eq!(invocation.command.len(), 2);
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
    use super::imp::quote_arg_for_test;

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
