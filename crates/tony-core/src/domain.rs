use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// Semantic role of a **Pane** inside a **Workspace**.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaneRole {
    Shell,
    Claude,
    Gemini,
    Codex,
    Ollama,
    OpenCode,
    Browser,
    Editor,
    Resources,
    Chrome,
    Custom(String),
}

/// Supported **Workspace** layout presets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayoutPreset {
    Split70_30,
    Split50_50,
    Focus,
}

/// Split axis for a binary **Pane** layout tree node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitAxis {
    Row,
    Col,
}

/// Recursive binary split tree representing **Pane** placement inside a **Workspace**.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LayoutNode {
    Leaf {
        pane_id: String,
    },
    Split {
        axis: SplitAxis,
        ratio_bp: u16,
        first: Box<LayoutNode>,
        second: Box<LayoutNode>,
    },
}

impl LayoutNode {
    /// Clamps split ratios into `[100, 900]` basis points recursively.
    #[must_use]
    pub fn normalized(self) -> Self {
        match self {
            Self::Leaf { pane_id } => Self::Leaf { pane_id },
            Self::Split {
                axis,
                ratio_bp,
                first,
                second,
            } => Self::Split {
                axis,
                ratio_bp: ratio_bp.clamp(100, 900),
                first: Box::new(first.normalized()),
                second: Box::new(second.normalized()),
            },
        }
    }
}

/// Persistent or managed **Workspace** domain entity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub root_dir: PathBuf,
    pub layout: LayoutPreset,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout_tree: Option<LayoutNode>,
    /// Memory lifecycle: every resource of this Workspace is pinned awake.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub keep_awake: bool,
    /// Optional Lucide icon identifier chosen by the user for the sidebar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Optional color swatch identifier chosen by the user for the sidebar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    pub panes: Vec<Pane>,
}

/// Persistent or managed **Pane** domain entity inside a **Workspace**.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pane {
    pub id: String,
    pub title: String,
    pub role: PaneRole,
    pub cwd: Option<PathBuf>,
    /// Claude conversation id this Pane always resumes (agent Panes only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_session_id: Option<String>,
    /// What the Pane had open: an editor's file path, a terminal's shell id or a web address.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

/// Suggested project directory discovered from configured seed roots (e.g. `~/Programming`, `~/Projects`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FolderSuggestion {
    pub name: String,
    pub path: PathBuf,
    pub source_root: String,
}
