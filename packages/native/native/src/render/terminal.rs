// Terminal capability detection — adapt rendering to the host emulator.

/// Identified terminal family.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TerminalKind {
    WindowsTerminal,
    Ghostty,
    Warp,
    Iterm2,
    Kitty,
    Wezterm,
    Alacritty,
    Vscode,
    Unknown,
}

/// Rendering capabilities the emulator is known to support.
#[derive(Clone, Copy, Debug, Default)]
pub struct Capabilities {
    pub truecolor: bool,
    pub hyperlinks: bool,
    pub kitty_keyboard: bool,
    pub unicode: bool,
    pub mouse: bool,
}

impl Capabilities {
    pub fn full() -> Self {
        Capabilities {
            truecolor: true,
            hyperlinks: true,
            kitty_keyboard: true,
            unicode: true,
            mouse: true,
        }
    }
}

pub struct TerminalInfo {
    pub kind: TerminalKind,
    pub name: String,
    pub capabilities: Capabilities,
}

/// Detect the terminal from a set of env vars (name -> value).
pub fn detect(env: &[(&str, &str)]) -> TerminalInfo {
    let get = |key: &str| -> Option<&str> { env.iter().find(|(k, _)| *k == key).map(|(_, v)| *v) };

    let program = get("TERM_PROGRAM").unwrap_or("");
    let term = get("TERM").unwrap_or("");
    let colorterm = get("COLORTERM").unwrap_or("");
    let is_kitty = get("KITTY_WINDOW_ID").is_some();
    let is_wez = get("WEZTERM_PROGRAM").is_some();
    let is_vscode = program == "vscode";
    let is_wsl = get("WSL_DISTRO_NAME").is_some();

    let kind = if program == "ghostty" {
        TerminalKind::Ghostty
    } else if program == "WarpTerminal" {
        TerminalKind::Warp
    } else if program == "iTerm.app" {
        TerminalKind::Iterm2
    } else if program == "WezTerm" || is_wez {
        TerminalKind::Wezterm
    } else if is_vscode {
        TerminalKind::Vscode
    } else if is_kitty {
        TerminalKind::Kitty
    } else if get("WT_SESSION").is_some() {
        TerminalKind::WindowsTerminal
    } else if term.contains("alacritty") {
        TerminalKind::Alacritty
    } else {
        TerminalKind::Unknown
    };

    let known = kind != TerminalKind::Unknown;
    let truecolor = colorterm == "truecolor" || colorterm == "24bit" || known;
    let hyperlinks = known;
    let kitty_keyboard = kind == TerminalKind::Kitty;
    let c_locale = false;
    let unicode = !c_locale;
    let mouse = known && !(is_wsl && get("WSL_INTEROP").is_none());

    TerminalInfo {
        kind,
        name: if program.is_empty() {
            term.to_string()
        } else {
            program.to_string()
        },
        capabilities: Capabilities {
            truecolor,
            hyperlinks,
            kitty_keyboard,
            unicode,
            mouse,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_kitty_plus_truecolor() {
        let info = detect(&[
            ("TERM_PROGRAM", "kitty"),
            ("KITTY_WINDOW_ID", "1"),
            ("COLORTERM", "truecolor"),
        ]);
        assert_eq!(info.kind, TerminalKind::Kitty);
        assert!(info.capabilities.truecolor);
        assert!(info.capabilities.kitty_keyboard);
    }

    #[test]
    fn unknown_is_basic() {
        let info = detect(&[("TERM", "xterm")]);
        assert_eq!(info.kind, TerminalKind::Unknown);
    }
}
