// Helion Rust rendering engine.
//
// The native render runtime: cell screen with dirty-region tracking, double
// buffering, incremental diffs, frame scheduler, motion design, time-based
// animation, render cache, unicode measurement, terminal detection and the
// performance monitor.
//
// The napi-rs bindings in ../lib.rs expose a `RenderCore` factory to the
// TypeScript side; TypeScript never touches the terminal directly. This module
// is deliberately free of business logic.

pub mod animation;
pub mod cache;
pub mod motion;
pub mod perf;
pub mod scheduler;
pub mod terminal;
pub mod unicode;

use std::fmt::Write;

// --- Shared cell model ------------------------------------------------------

/// Foreground/background color of a cell.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Color {
    /// 16 ANSI basic colors (30-37 / 90-97).
    Basic { code: u8 },
    /// 256-color palette index.
    Indexed { n: u8 },
    /// Truecolor.
    Rgb { r: u8, g: u8, b: u8 },
}

impl Color {
    pub fn rgb(r: u8, g: u8, b: u8) -> Self {
        Color::Rgb { r, g, b }
    }

    pub fn indexed(n: u8) -> Self {
        Color::Indexed { n }
    }
}

/// Visual attributes of a cell.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Style {
    pub fg: Option<Color>,
    pub bg: Option<Color>,
    pub bold: bool,
    pub dim: bool,
    pub italic: bool,
    pub underline: bool,
    pub reverse: bool,
    pub strike: bool,
}

impl Style {
    pub fn is_empty(&self) -> bool {
        self.fg.is_none()
            && self.bg.is_none()
            && !self.bold
            && !self.dim
            && !self.italic
            && !self.underline
            && !self.reverse
            && !self.strike
    }
}

impl std::fmt::Display for Style {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mut parts: Vec<String> = Vec::new();
        if let Some(color) = &self.fg {
            parts.push(color_sgr(color, false));
        }
        if let Some(color) = &self.bg {
            parts.push(color_sgr(color, true));
        }
        if self.bold {
            parts.push("1".into());
        }
        if self.dim {
            parts.push("2".into());
        }
        if self.italic {
            parts.push("3".into());
        }
        if self.underline {
            parts.push("4".into());
        }
        if self.reverse {
            parts.push("7".into());
        }
        if self.strike {
            parts.push("9".into());
        }
        if parts.is_empty() {
            Ok(())
        } else {
            write!(f, "\u{1b}[{}m", parts.join(";"))
        }
    }
}

pub fn sgr_reset() -> &'static str {
    "\u{1b}[0m"
}

fn color_sgr(color: &Color, is_bg: bool) -> String {
    match color {
        Color::Basic { code } => {
            let base = *code as i32;
            let adjusted = if is_bg { base + 10 } else { base };
            adjusted.to_string()
        }
        Color::Indexed { n } => {
            format!("{}{}", if is_bg { "48;5;" } else { "38;5;" }, n)
        }
        Color::Rgb { r, g, b } => {
            format!("{}{};{};{}", if is_bg { "48;2;" } else { "38;2;" }, r, g, b)
        }
    }
}

/// One terminal cell: a single grapheme plus its style.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cell {
    pub text: String,
    pub style: Style,
}

impl Cell {
    pub fn blank() -> Self {
        Cell {
            text: " ".to_string(),
            style: Style::default(),
        }
    }
}

/// A contiguous horizontal run of changed cells on one row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CellPatch {
    pub row: u32,
    pub col: u32,
    pub cells: Vec<Cell>,
}

// --- Screen + double buffer -------------------------------------------------

/// Backing grid. Renders into the back buffer; only changed cells are emitted.
pub struct Screen {
    cols: u32,
    rows: u32,
    grid: Vec<Vec<Cell>>,
}

impl Screen {
    pub fn new(cols: u32, rows: u32) -> Self {
        let grid = Self::blank_grid(cols, rows);
        Screen { cols, rows, grid }
    }

    fn blank_grid(cols: u32, rows: u32) -> Vec<Vec<Cell>> {
        let mut g = Vec::with_capacity(rows as usize);
        for _ in 0..rows {
            let mut row = Vec::with_capacity(cols as usize);
            for _ in 0..cols {
                row.push(Cell::blank());
            }
            g.push(row);
        }
        g
    }

    pub fn cols(&self) -> u32 {
        self.cols
    }

    pub fn rows(&self) -> u32 {
        self.rows
    }

    pub fn resize(&mut self, cols: u32, rows: u32) {
        if cols == self.cols && rows == self.rows {
            return;
        }
        let mut g = Self::blank_grid(cols, rows);
        for r in 0..rows.min(self.rows) as usize {
            for c in 0..cols.min(self.cols) as usize {
                g[r][c] = self.grid[r][c].clone();
            }
        }
        self.grid = g;
        self.cols = cols;
        self.rows = rows;
    }

    pub fn clear(&mut self, style: &Style) {
        for row in &mut self.grid {
            for cell in row.iter_mut() {
                *cell = Cell {
                    text: " ".to_string(),
                    style: style.clone(),
                };
            }
        }
    }

    /// Put text at (row, col), advancing by glyph width.
    pub fn put(&mut self, row: u32, col: u32, text: &str, style: &Style) {
        if row >= self.rows || col >= self.cols {
            return;
        }
        let mut c = col as usize;
        for ch in text.chars() {
            if c >= self.cols as usize {
                break;
            }
            let width = unicode::char_width(ch) as usize;
            self.grid[row as usize][c] = Cell {
                text: ch.to_string(),
                style: style.clone(),
            };
            if width == 2 && c + 1 < self.cols as usize {
                self.grid[row as usize][c + 1] = Cell {
                    text: String::new(),
                    style: style.clone(),
                };
            }
            c += width.max(1);
        }
    }

    pub fn cell(&self, row: u32, col: u32) -> Option<&Cell> {
        self.grid.get(row as usize)?.get(col as usize)
    }

    pub fn row(&self, row: u32) -> &[Cell] {
        self.grid
            .get(row as usize)
            .map(Vec::as_slice)
            .unwrap_or(&[])
    }
}

/// Compute the minimal horizontal runs that differ between two rows.
pub fn diff_cells(prev: &[Cell], next: &[Cell], row: u32) -> Vec<CellPatch> {
    let len = prev.len().max(next.len());
    let mut patches = Vec::new();
    let mut run_start: Option<usize> = None;
    let mut run: Vec<Cell> = Vec::new();

    for i in 0..len {
        let same = match (prev.get(i), next.get(i)) {
            (Some(a), Some(b)) => a.text == b.text && a.style == b.style,
            _ => false,
        };
        if same {
            if let Some(start) = run_start.take() {
                patches.push(CellPatch {
                    row,
                    col: start as u32,
                    cells: std::mem::take(&mut run),
                });
            }
        } else {
            if run_start.is_none() {
                run_start = Some(i);
            }
            run.push(next.get(i).cloned().unwrap_or_else(Cell::blank));
        }
    }
    if let Some(start) = run_start {
        patches.push(CellPatch {
            row,
            col: start as u32,
            cells: run,
        });
    }
    patches
}

fn same_row(a: &[Cell], b: &[Cell]) -> bool {
    a.len() == b.len() && a.iter().zip(b.iter()).all(|(x, y)| x == y)
}

/// Front/back double buffer. `present` returns only the changed runs.
pub struct DoubleBuffer {
    pub front: Screen,
    pub back: Screen,
}

impl DoubleBuffer {
    pub fn new(cols: u32, rows: u32) -> Self {
        DoubleBuffer {
            front: Screen::new(cols, rows),
            back: Screen::new(cols, rows),
        }
    }

    pub fn resize(&mut self, cols: u32, rows: u32) {
        self.front.resize(cols, rows);
        self.back.resize(cols, rows);
    }

    /// Diff back-vs-front, return patches, then swap. `None` when unchanged.
    pub fn present(&mut self) -> Option<Vec<CellPatch>> {
        let mut patches = Vec::new();
        for r in 0..self.front.rows {
            let (front_row, back_row) = {
                let f = self.front.row(r);
                let b = self.back.row(r);
                (f.to_vec(), b.to_vec())
            };
            if same_row(&front_row, &back_row) {
                continue;
            }
            patches.extend(diff_cells(&front_row, &back_row, r));
        }
        if patches.is_empty() {
            return None;
        }
        std::mem::swap(&mut self.front, &mut self.back);
        Some(patches)
    }

    pub fn dirty_count(&self) -> u32 {
        let mut n = 0;
        for r in 0..self.front.rows {
            if !same_row(self.front.row(r), self.back.row(r)) {
                n += 1;
            }
        }
        n
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn style_bold() -> Style {
        Style {
            bold: true,
            ..Style::default()
        }
    }

    #[test]
    fn double_buffer_emits_only_changed_cells() {
        let mut db = DoubleBuffer::new(10, 3);
        db.back.put(0, 0, "hello", &Style::default());
        let patches = db.present().expect("first paint is a change");
        assert_eq!(patches.len(), 1);
        assert_eq!(patches[0].row, 0);
        assert_eq!(patches[0].col, 0);
        assert_eq!(patches[0].cells.len(), 5);

        // No change -> no paint.
        assert!(db.present().is_none());

        // Only the changed run is emitted.
        db.back.put(0, 0, "hellx", &Style::default());
        let patches = db.present().expect("change");
        assert_eq!(patches.len(), 1);
        assert_eq!(patches[0].col, 4);
        assert_eq!(patches[0].cells.len(), 1);
    }

    #[test]
    fn style_change_is_a_change() {
        let mut db = DoubleBuffer::new(4, 1);
        db.back.put(0, 0, "abc", &Style::default());
        let _ = db.present();
        db.back.put(0, 0, "abc", &style_bold());
        assert!(db.present().is_some());
    }

    #[test]
    fn diff_handles_insertion_at_front() {
        let a = vec![Cell::blank(); 3];
        let mut b = a.clone();
        b[0] = Cell {
            text: "x".into(),
            style: Style::default(),
        };
        let patches = diff_cells(&a, &b, 0);
        assert_eq!(patches.len(), 1);
        assert_eq!(patches[0].col, 0);
    }
}
