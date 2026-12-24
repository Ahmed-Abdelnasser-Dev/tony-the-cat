use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use tony_core::{
    FolderSuggestion, LayoutNode, LayoutPreset, Pane, PaneRole, SystemToolResolver, ToolResolver,
    Workspace,
};
use tony_daemon::folders::{
    default_seed_roots, derive_workspace_name, discover_folder_suggestions, expand_tilde,
};
use tony_daemon::persistence::WorkspaceConfigStore;
use tony_pty::{PtySpawnConfig, ShellOption, detect_available_shells};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentKind {
    Claude,
    Gemini,
    Codex,
    Ollama,
    #[serde(rename = "opencode", alias = "open_code")]
    OpenCode,
}

impl AgentKind {
    pub const ALL: [Self; 5] =
        [Self::Claude, Self::Gemini, Self::Codex, Self::Ollama, Self::OpenCode];

    #[must_use]
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Claude => "Claude",
            Self::Gemini => "Gemini",
            Self::Codex => "Codex",
            Self::Ollama => "Ollama",
            Self::OpenCode => "OpenCode",
        }
    }

    #[must_use]
    pub const fn candidates(self) -> &'static [&'static str] {
        match self {
            Self::Claude => &["claude"],
            Self::Gemini => &["gemini", "agy"],
            Self::Codex => &["codex"],
            Self::Ollama => &["ollama"],
            Self::OpenCode => &["opencode"],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PaneKind {
    Terminal { shell_id: Option<String> },
    Agent { agent: AgentKind },
    Files,
    Editor { file_path: Option<PathBuf> },
    System,
    Webpage { url: String },
}

impl PaneKind {
    #[must_use]
    pub fn is_pty(&self) -> bool {
        matches!(self, Self::Terminal { .. } | Self::Agent { .. })
    }

    #[must_use]
    pub fn default_title(&self) -> String {
        match self {
            Self::Terminal { .. } => "Main Shell".into(),
            Self::Agent { agent } => agent.display_name().into(),
            Self::Files => "File Explorer".into(),
            Self::Editor { file_path } => file_path
                .as_deref()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
                .map_or_else(|| "Text Editor".into(), ToString::to_string),
            Self::System => "System & Containers".into(),
            Self::Webpage { .. } => "Webpage".into(),
        }
    }

    fn to_core_role(&self) -> PaneRole {
        match self {
            Self::Terminal { .. } => PaneRole::Shell,
            Self::Agent {
                agent: AgentKind::Claude,
            } => PaneRole::Claude,
            Self::Agent {
                agent: AgentKind::Gemini,
            } => PaneRole::Gemini,
            Self::Agent {
                agent: AgentKind::Codex,
            } => PaneRole::Codex,
            Self::Agent {
                agent: AgentKind::Ollama,
            } => PaneRole::Ollama,
            Self::Agent {
                agent: AgentKind::OpenCode,
            } => PaneRole::OpenCode,
            Self::Files => PaneRole::Custom("files".into()),
            Self::Editor { .. } => PaneRole::Editor,
            Self::System => PaneRole::Resources,
            Self::Webpage { .. } => PaneRole::Browser,
        }
    }

    /// What must survive a restart besides the role; see [`Pane::target`].
    fn to_target(&self) -> Option<String> {
        match self {
            Self::Terminal { shell_id } => shell_id.clone(),
            // A path that is not UTF-8 cannot be written to TOML; the Pane then opens empty.
            Self::Editor { file_path } => file_path.as_deref().and_then(Path::to_str).map(str::to_owned),
            Self::Webpage { url } => Some(url.clone()),
            Self::Agent { .. } | Self::Files | Self::System => None,
        }
    }

    fn from_core(role: &PaneRole, target: Option<&str>) -> Self {
        let target = target.map(str::to_owned);
        match role {
            PaneRole::Shell | PaneRole::Chrome => Self::Terminal { shell_id: target },
            PaneRole::Claude => Self::Agent {
                agent: AgentKind::Claude,
            },
            PaneRole::Gemini => Self::Agent {
                agent: AgentKind::Gemini,
            },
            PaneRole::Codex => Self::Agent {
                agent: AgentKind::Codex,
            },
            PaneRole::Ollama => Self::Agent {
                agent: AgentKind::Ollama,
            },
            PaneRole::OpenCode => Self::Agent {
                agent: AgentKind::OpenCode,
            },
            PaneRole::Editor => Self::Editor { file_path: target.map(PathBuf::from) },
            PaneRole::Resources => Self::System,
            PaneRole::Browser => Self::Webpage {
                url: target.unwrap_or_else(|| "http://localhost:5173".into()),
            },
            PaneRole::Custom(tag) if tag == "files" => Self::Files,
            PaneRole::Custom(_) => Self::Terminal { shell_id: None },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopPane {
    pub id: String,
    pub title: String,
    pub kind: PaneKind,
    pub cwd: Option<PathBuf>,
    pub running: bool,
    /// Claude conversation id this Pane always resumes; `None` for every other Pane.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_session_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopWorkspace {
    pub id: String,
    pub name: String,
    pub root_dir: PathBuf,
    pub git_branch: Option<String>,
    pub layout: LayoutPreset,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout_tree: Option<LayoutNode>,
    /// Memory lifecycle: pins every resource of this Workspace awake.
    #[serde(default)]
    pub keep_awake: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    pub focused_pane_id: Option<String>,
    pub panes: Vec<DesktopPane>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IntegrationItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirEntryItem {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub modified_ms: Option<u64>,
    pub is_hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapSnapshot {
    pub workspaces: Vec<DesktopWorkspace>,
    pub active_workspace_id: Option<String>,
    pub available_shells: Vec<ShellOption>,
    /// Agents found on this computer.
    pub available_agents: Vec<AgentKind>,
    pub suggested_folders: Vec<FolderSuggestion>,
    pub integrations: Vec<IntegrationItem>,
}

pub struct CockpitManager {
    store: WorkspaceConfigStore,
    workspaces: Vec<DesktopWorkspace>,
    active_workspace_id: Option<String>,
    last_split_layout: HashMap<String, LayoutPreset>,
    next_id: u64,
}

impl CockpitManager {
    pub fn load(store: WorkspaceConfigStore) -> anyhow::Result<Self> {
        let config_exists = store.path().exists();
        let loaded = store.load()?;
        let mut workspaces: Vec<DesktopWorkspace> = loaded
            .workspaces
            .into_iter()
            .map(|ws| {
                let git_branch = read_git_branch(&ws.root_dir);
                let panes: Vec<DesktopPane> = ws
                    .panes
                    .into_iter()
                    .map(|p| DesktopPane {
                        id: p.id,
                        title: p.title,
                        kind: PaneKind::from_core(&p.role, p.target.as_deref()),
                        cwd: p.cwd,
                        running: false,
                        agent_session_id: p.agent_session_id,
                    })
                    .collect();
                let focused_pane_id = panes.first().map(|p| p.id.clone());
                DesktopWorkspace {
                    id: ws.id,
                    name: ws.name,
                    root_dir: ws.root_dir,
                    git_branch,
                    layout: ws.layout,
                    layout_tree: ws.layout_tree.map(LayoutNode::normalized),
                    keep_awake: ws.keep_awake,
                    icon: ws.icon,
                    color: ws.color,
                    focused_pane_id,
                    panes,
                }
            })
            .collect();

        let mut next_id = 100u64;
        for ws in &workspaces {
            if let Some(n) = parse_seq_id(&ws.id) {
                next_id = next_id.max(n + 1);
            }
            for p in &ws.panes {
                if let Some(n) = parse_seq_id(&p.id) {
                    next_id = next_id.max(n + 1);
                }
            }
        }

        if workspaces.is_empty() && !config_exists {
            let fallback_dir = default_workspace_dir();
            let name = derive_workspace_name(&fallback_dir, None);
            let branch = read_git_branch(&fallback_dir);
            let pane_id = "pane-1".to_string();
            workspaces.push(DesktopWorkspace {
                id: "ws-1".to_string(),
                name,
                root_dir: fallback_dir.clone(),
                git_branch: branch,
                layout: LayoutPreset::Split70_30,
                layout_tree: None,
                keep_awake: false,
                icon: None,
                color: None,
                focused_pane_id: Some(pane_id.clone()),
                panes: vec![DesktopPane {
                    id: pane_id,
                    title: "Main Shell".into(),
                    kind: PaneKind::Terminal { shell_id: None },
                    cwd: Some(fallback_dir),
                    running: false,
                    agent_session_id: None,
                }],
            });
        }

        // Cold launch starts in the resting "No active workspace" state so zero PTYs or
        // browser webviews are spawned until the user explicitly opens a workspace.
        let _ = loaded.active_workspace_id;
        let active_workspace_id: Option<String> = None;

        let last_split_layout = workspaces
            .iter()
            .filter(|w| w.layout != LayoutPreset::Focus)
            .map(|w| (w.id.clone(), w.layout))
            .collect();

        let manager = Self {
            store,
            workspaces,
            active_workspace_id,
            last_split_layout,
            next_id,
        };
        // Not a load failure: the settings were read fine, and the next change reports the problem.
        if let Err(err) = manager.persist() {
            eprintln!("tony-the-cat: could not write settings: {err}");
        }
        Ok(manager)
    }

    fn alloc_id(&mut self, prefix: &str) -> String {
        self.next_id += 1;
        format!("{prefix}-{}", self.next_id)
    }

    pub fn persist(&self) -> anyhow::Result<()> {
        let core_ws: Vec<Workspace> = self
            .workspaces
            .iter()
            .map(|ws| Workspace {
                id: ws.id.clone(),
                name: ws.name.clone(),
                root_dir: ws.root_dir.clone(),
                kitty_tab_id: None,
                layout: ws.layout,
                layout_tree: ws.layout_tree.clone(),
                keep_awake: ws.keep_awake,
                icon: ws.icon.clone(),
                color: ws.color.clone(),
                panes: ws
                    .panes
                    .iter()
                    .map(|p| Pane {
                        id: p.id.clone(),
                        title: p.title.clone(),
                        role: p.kind.to_core_role(),
                        kitty_window_id: None,
                        cwd: p.cwd.clone(),
                        agent_session_id: p.agent_session_id.clone(),
                        target: p.kind.to_target(),
                    })
                    .collect(),
            })
            .collect();
        self.store
            .save(&core_ws, self.active_workspace_id.as_deref())
    }

    #[must_use]
    pub fn snapshot(&self, resolver: &dyn ToolResolver) -> BootstrapSnapshot {
        let seed_roots = default_seed_roots(None);
        BootstrapSnapshot {
            workspaces: self.workspaces.clone(),
            active_workspace_id: self.active_workspace_id.clone(),
            available_shells: detect_available_shells(resolver),
            available_agents: AgentKind::ALL
                .into_iter()
                .filter(|a| resolver.resolve_binary(a.candidates()).is_some())
                .collect(),
            suggested_folders: discover_folder_suggestions(&seed_roots),
            integrations: detect_integrations(resolver),
        }
    }

    #[must_use]
    pub fn workspaces(&self) -> &[DesktopWorkspace] {
        &self.workspaces
    }

    #[must_use]
    pub fn active_workspace_id(&self) -> Option<&str> {
        self.active_workspace_id.as_deref()
    }

    pub fn create_workspace(
        &mut self,
        root_dir: &Path,
        requested_name: Option<&str>,
    ) -> anyhow::Result<DesktopWorkspace> {
        let expanded = expand_tilde(root_dir, None);
        if !expanded.is_dir() {
            anyhow::bail!("folder does not exist: {}", expanded.display());
        }
        let ws_id = self.alloc_id("ws");
        let pane_id = self.alloc_id("pane");
        let name = derive_workspace_name(&expanded, requested_name);
        let branch = read_git_branch(&expanded);
        let ws = DesktopWorkspace {
            id: ws_id.clone(),
            name,
            root_dir: expanded.clone(),
            git_branch: branch,
            layout: LayoutPreset::Split70_30,
            layout_tree: None,
            keep_awake: false,
            icon: None,
            color: None,
            focused_pane_id: Some(pane_id.clone()),
            panes: vec![DesktopPane {
                id: pane_id,
                title: "Main Shell".into(),
                kind: PaneKind::Terminal { shell_id: None },
                cwd: Some(expanded),
                running: false,
                agent_session_id: None,
            }],
        };
        self.workspaces.push(ws.clone());
        self.last_split_layout
            .insert(ws_id.clone(), LayoutPreset::Split70_30);
        self.active_workspace_id = Some(ws_id);
        self.persist()?;
        Ok(ws)
    }

    pub fn switch_workspace(&mut self, workspace_id: &str) -> anyhow::Result<()> {
        if !self.workspaces.iter().any(|w| w.id == workspace_id) {
            anyhow::bail!("project not found: {workspace_id}");
        }
        self.active_workspace_id = Some(workspace_id.to_string());
        self.persist()
    }

    pub fn set_active_workspace(&mut self, workspace_id: Option<&str>) -> anyhow::Result<()> {
        if let Some(id) = workspace_id {
            if !self.workspaces.iter().any(|w| w.id == id) {
                anyhow::bail!("project not found: {id}");
            }
            self.active_workspace_id = Some(id.to_string());
        } else {
            self.active_workspace_id = None;
        }
        self.persist()
    }

    /// Picks the next awake (non-asleep) workspace in sidebar order after `excluding_id`,
    /// wrapping around. Returns `None` if no other awake workspace exists.
    #[must_use]
    pub fn next_awake_workspace_id(
        &self,
        excluding_id: &str,
        asleep_ids: &std::collections::HashSet<String>,
    ) -> Option<String> {
        let len = self.workspaces.len();
        if len <= 1 {
            return None;
        }
        let start = self
            .workspaces
            .iter()
            .position(|w| w.id == excluding_id)
            .unwrap_or(0);
        for offset in 1..len {
            let candidate = &self.workspaces[(start + offset) % len];
            if candidate.id != excluding_id && !asleep_ids.contains(&candidate.id) {
                return Some(candidate.id.clone());
            }
        }
        None
    }

    /// True when `pane_id` belongs to the active Workspace. Inactive Workspaces are
    /// "idle": their Panes are not rendered, so live UI events for them are skipped.
    pub fn is_pane_active(&self, pane_id: &str) -> bool {
        let Some(active) = self.active_workspace_id.as_deref() else {
            return false;
        };
        self.workspaces
            .iter()
            .any(|w| w.id == active && w.panes.iter().any(|p| p.id == pane_id))
    }

    /// Id of the Workspace that owns `pane_id`, if any.
    #[must_use]
    pub fn workspace_of_pane(&self, pane_id: &str) -> Option<String> {
        self.find_pane(pane_id).map(|(ws, _)| ws.id.clone())
    }

    /// Pane ids of every Workspace that is not the active one.
    pub fn inactive_pane_ids(&self) -> Vec<String> {
        let active = self.active_workspace_id.as_deref();
        self.workspaces
            .iter()
            .filter(|w| Some(w.id.as_str()) != active)
            .flat_map(|w| w.panes.iter().map(|p| p.id.clone()))
            .collect()
    }

    pub fn set_keep_awake(&mut self, workspace_id: &str, keep_awake: bool) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        ws.keep_awake = keep_awake;
        self.persist()
    }

    pub fn rename_workspace(
        &mut self,
        workspace_id: &str,
        new_name: &str,
    ) -> anyhow::Result<()> {
        let trimmed = new_name.trim();
        if trimmed.is_empty() {
            anyhow::bail!("the project name cannot be empty");
        }
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        ws.name = trimmed.to_string();
        self.persist()
    }

    pub fn reorder_workspaces(&mut self, ordered_ids: &[String]) -> anyhow::Result<()> {
        let mut by_id: HashMap<String, DesktopWorkspace> = self
            .workspaces
            .drain(..)
            .map(|ws| (ws.id.clone(), ws))
            .collect();
        let mut reordered = Vec::with_capacity(by_id.len());
        for id in ordered_ids {
            if let Some(ws) = by_id.remove(id) {
                reordered.push(ws);
            }
        }
        // Preserve any remaining workspaces deterministically if caller omitted them.
        let mut leftover: Vec<DesktopWorkspace> = by_id.into_values().collect();
        leftover.sort_by(|a, b| a.id.cmp(&b.id));
        reordered.extend(leftover);
        self.workspaces = reordered;
        self.persist()
    }

    pub fn update_workspace_appearance(
        &mut self,
        workspace_id: &str,
        icon: Option<String>,
        color: Option<String>,
    ) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        ws.icon = sanitize_appearance_token(icon);
        ws.color = sanitize_appearance_token(color);
        self.persist()
    }

    pub fn remove_workspace(&mut self, workspace_id: &str) -> anyhow::Result<Vec<String>> {
        let Some(idx) = self.workspaces.iter().position(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        let removed = self.workspaces.remove(idx);
        self.last_split_layout.remove(workspace_id);
        let pane_ids: Vec<String> = removed.panes.into_iter().map(|p| p.id).collect();
        if self.active_workspace_id.as_deref() == Some(workspace_id) {
            self.active_workspace_id = self.workspaces.first().map(|w| w.id.clone());
        }
        self.persist()?;
        Ok(pane_ids)
    }

    pub fn set_layout(
        &mut self,
        workspace_id: &str,
        layout: LayoutPreset,
    ) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        ws.layout = layout;
        if layout != LayoutPreset::Focus {
            self.last_split_layout.insert(workspace_id.to_string(), layout);
        }
        self.persist()
    }

    pub fn set_layout_tree(
        &mut self,
        workspace_id: &str,
        layout: LayoutPreset,
        layout_tree: Option<LayoutNode>,
        pane_order: Option<Vec<String>>,
    ) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        ws.layout = layout;
        if layout != LayoutPreset::Focus {
            self.last_split_layout.insert(workspace_id.to_string(), layout);
        }
        ws.layout_tree = layout_tree.map(LayoutNode::normalized);
        if let Some(order) = pane_order {
            reorder_panes(&mut ws.panes, &order);
        }
        self.persist()
    }

    pub fn open_or_focus_pane(
        &mut self,
        workspace_id: &str,
        kind: PaneKind,
        force_new: bool,
        custom_title: Option<String>,
    ) -> anyhow::Result<(DesktopPane, bool)> {
        let existing_id = if !force_new {
            let ws = self
                .workspaces
                .iter()
                .find(|w| w.id == workspace_id)
                .ok_or_else(|| anyhow::anyhow!("project not found: {workspace_id}"))?;
            match &kind {
                PaneKind::Agent { agent } => ws
                    .panes
                    .iter()
                    .find(|p| matches!(p.kind, PaneKind::Agent { agent: a } if a == *agent))
                    .map(|p| p.id.clone()),
                PaneKind::Files => ws
                    .panes
                    .iter()
                    .find(|p| matches!(p.kind, PaneKind::Files))
                    .map(|p| p.id.clone()),
                PaneKind::System => ws
                    .panes
                    .iter()
                    .find(|p| matches!(p.kind, PaneKind::System))
                    .map(|p| p.id.clone()),
                PaneKind::Editor { file_path: Some(fp) } => ws
                    .panes
                    .iter()
                    .find(|p| matches!(&p.kind, PaneKind::Editor { file_path: Some(efp) } if efp == fp))
                    .map(|p| p.id.clone()),
                _ => None,
            }
        } else {
            None
        };

        if let Some(pid) = existing_id {
            let ws = self
                .workspaces
                .iter_mut()
                .find(|w| w.id == workspace_id)
                .expect("workspace exists");
            ws.focused_pane_id = Some(pid.clone());
            let pane = ws
                .panes
                .iter_mut()
                .find(|p| p.id == pid)
                .expect("pane exists");
            let cloned = pane.clone();
            self.persist()?;
            return Ok((cloned, false));
        }

        let pane_id = self.alloc_id("pane");
        let ws = self
            .workspaces
            .iter_mut()
            .find(|w| w.id == workspace_id)
            .ok_or_else(|| anyhow::anyhow!("project not found: {workspace_id}"))?;

        let pane = DesktopPane {
            id: pane_id.clone(),
            title: custom_title.unwrap_or_else(|| kind.default_title()),
            kind,
            cwd: Some(ws.root_dir.clone()),
            running: false,
            agent_session_id: None,
        };
        ws.panes.push(pane.clone());
        ws.focused_pane_id = Some(pane_id);
        if ws.layout == LayoutPreset::Focus {
            ws.layout = self
                .last_split_layout
                .get(workspace_id)
                .copied()
                .unwrap_or(LayoutPreset::Split70_30);
        }
        self.persist()?;
        Ok((pane, true))
    }

    pub fn focus_pane(&mut self, workspace_id: &str, pane_id: &str) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        if !ws.panes.iter().any(|p| p.id == pane_id) {
            anyhow::bail!("session not found: {pane_id}");
        }
        ws.focused_pane_id = Some(pane_id.to_string());
        self.persist()
    }

    pub fn close_pane(&mut self, workspace_id: &str, pane_id: &str) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        ws.panes.retain(|p| p.id != pane_id);
        ws.layout_tree = ws
            .layout_tree
            .take()
            .and_then(|tree| prune_pane_from_tree(tree, pane_id));
        if ws.focused_pane_id.as_deref() == Some(pane_id) {
            ws.focused_pane_id = ws.panes.first().map(|p| p.id.clone());
        }
        self.persist()
    }

    pub fn update_pane_url(
        &mut self,
        workspace_id: &str,
        pane_id: &str,
        url: String,
    ) -> anyhow::Result<()> {
        let trimmed = url.trim();
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
            anyhow::bail!("only http:// or https:// URLs are supported");
        }
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        let Some(pane) = ws.panes.iter_mut().find(|p| p.id == pane_id) else {
            anyhow::bail!("session not found: {pane_id}");
        };
        if let PaneKind::Webpage { url: slot } = &mut pane.kind {
            *slot = trimmed.to_string();
        }
        self.persist()
    }

    pub fn swap_panes(
        &mut self,
        workspace_id: &str,
        source_pane_id: &str,
        target_pane_id: &str,
    ) -> anyhow::Result<()> {
        let Some(ws) = self.workspaces.iter_mut().find(|w| w.id == workspace_id) else {
            anyhow::bail!("project not found: {workspace_id}");
        };
        let Some(src_idx) = ws.panes.iter().position(|p| p.id == source_pane_id) else {
            anyhow::bail!("session not found: {source_pane_id}");
        };
        let Some(dst_idx) = ws.panes.iter().position(|p| p.id == target_pane_id) else {
            anyhow::bail!("session not found: {target_pane_id}");
        };
        if src_idx != dst_idx {
            ws.panes.swap(src_idx, dst_idx);
            if let Some(ref mut tree) = ws.layout_tree {
                swap_panes_in_tree(tree, source_pane_id, target_pane_id);
            }
            self.persist()?;
        }
        Ok(())
    }

    pub fn set_pane_running(&mut self, pane_id: &str, running: bool) {
        for ws in &mut self.workspaces {
            if let Some(p) = ws.panes.iter_mut().find(|p| p.id == pane_id) {
                p.running = running;
            }
        }
    }

    #[must_use]
    pub fn find_pane(&self, pane_id: &str) -> Option<(&DesktopWorkspace, &DesktopPane)> {
        for ws in &self.workspaces {
            if let Some(p) = ws.panes.iter().find(|p| p.id == pane_id) {
                return Some((ws, p));
            }
        }
        None
    }

    /// Returns the Claude session id for a Claude agent **Pane**, assigning (and persisting) a
    /// fresh UUID v4 the first time. `None` for every other Pane, including Gemini and Codex.
    pub fn ensure_agent_session_id(&mut self, pane_id: &str) -> Option<String> {
        let pane = self
            .workspaces
            .iter_mut()
            .flat_map(|ws| ws.panes.iter_mut())
            .find(|p| p.id == pane_id)?;
        if !matches!(
            pane.kind,
            PaneKind::Agent {
                agent: AgentKind::Claude
            }
        ) {
            return None;
        }
        if let Some(id) = &pane.agent_session_id {
            return Some(id.clone());
        }
        let id = uuid::Uuid::new_v4().to_string();
        pane.agent_session_id = Some(id.clone());
        if let Err(err) = self.persist() {
            eprintln!("failed to persist agent session id for {pane_id}: {err}");
        }
        Some(id)
    }

    /// Memory-lifecycle facts for a PTY **Pane**: `(is_agent, pinned)`. Pinned (Never-auto)
    /// are Gemini/Codex agents and Claude agents without a session id. `None` for non-PTY Panes.
    #[must_use]
    pub fn pty_lifecycle_info(&self, pane_id: &str) -> Option<(bool, bool)> {
        let (_, pane) = self.find_pane(pane_id)?;
        match &pane.kind {
            PaneKind::Terminal { .. } => Some((false, false)),
            PaneKind::Agent {
                agent: AgentKind::Claude,
            } => Some((true, pane.agent_session_id.is_none())),
            PaneKind::Agent { .. } => Some((true, true)),
            _ => None,
        }
    }

    /// True when launching this **Pane** resumes an existing Claude transcript.
    #[must_use]
    pub fn is_resuming_agent(&self, pane_id: &str) -> bool {
        self.find_pane(pane_id)
            .and_then(|(_, p)| claude_session_of(p))
            .is_some_and(|id| claude_transcript_exists(id))
    }

    #[must_use]
    pub fn build_spawn_config(
        &self,
        pane_id: &str,
        cols: u16,
        rows: u16,
        resolver: &dyn ToolResolver,
    ) -> Option<PtySpawnConfig> {
        let (ws, pane) = self.find_pane(pane_id)?;
        let cwd = pane.cwd.clone().or_else(|| Some(ws.root_dir.clone()));
        let shells = detect_available_shells(resolver);

        match &pane.kind {
            PaneKind::Terminal { shell_id } => {
                let chosen = shell_id
                    .as_deref()
                    .and_then(|id| shells.iter().find(|s| s.id == id))
                    .or_else(|| shells.iter().find(|s| s.is_default))
                    .or_else(|| shells.first());
                let (program, args) = if let Some(s) = chosen {
                    (s.program.clone(), s.args.clone())
                } else {
                    #[cfg(windows)]
                    {
                        ("cmd.exe".into(), vec![])
                    }
                    #[cfg(not(windows))]
                    {
                        ("/bin/sh".into(), vec![])
                    }
                };
                Some(PtySpawnConfig {
                    pane_id: pane.id.clone(),
                    cwd,
                    program,
                    args,
                    env: terminal_path_env(resolver),
                    env_remove: crate::graphics::env_to_hide(),
                    cols,
                    rows,
                })
            }
            PaneKind::Agent { agent } => {
                let bin = resolver.resolve_binary(agent.candidates());
                let default_shell = shells
                    .iter()
                    .find(|s| s.is_default)
                    .or_else(|| shells.first());
                let extra_args = claude_session_of(pane)
                    .map(|id| claude_session_args(id, claude_transcript_exists(id)))
                    .unwrap_or_default();
                let (program, args) = agent_spawn_command(
                    bin.as_deref(),
                    default_shell,
                    agent.display_name(),
                    SpawnPlatform::current(),
                    &extra_args,
                );
                Some(PtySpawnConfig {
                    pane_id: pane.id.clone(),
                    cwd,
                    program,
                    args,
                    env: terminal_path_env(resolver),
                    env_remove: crate::graphics::env_to_hide(),
                    cols,
                    rows,
                })
            }
            _ => None,
        }
    }
}

/// The session id of a Claude agent **Pane**, if it has one.
fn claude_session_of(pane: &DesktopPane) -> Option<&str> {
    match pane.kind {
        PaneKind::Agent {
            agent: AgentKind::Claude,
        } => pane.agent_session_id.as_deref(),
        _ => None,
    }
}

/// CLI arguments that pin a Claude launch to `session_id`: resume when Claude already wrote a
/// transcript for it, otherwise start a new conversation under that id.
#[must_use]
pub fn claude_session_args(session_id: &str, transcript_exists: bool) -> Vec<String> {
    let flag = if transcript_exists { "--resume" } else { "--session-id" };
    vec![flag.to_string(), session_id.to_string()]
}

/// Whether Claude has a transcript `<config>/projects/*/<session_id>.jsonl`, where `<config>` is
/// `CLAUDE_CONFIG_DIR` (when set and non-empty) or `~/.claude`.
#[must_use]
pub fn claude_transcript_exists(session_id: &str) -> bool {
    let base = match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => match dirs::home_dir() {
            Some(home) => home.join(".claude"),
            None => return false,
        },
    };
    let file = format!("{session_id}.jsonl");
    fs::read_dir(base.join("projects")).is_ok_and(|entries| {
        entries
            .flatten()
            .any(|project| project.path().join(&file).is_file())
    })
}

/// Target platform for [`agent_spawn_command`]; a plain enum so every branch is testable anywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpawnPlatform {
    Unix,
    Windows,
}

impl SpawnPlatform {
    #[must_use]
    pub const fn current() -> Self {
        #[cfg(windows)]
        {
            Self::Windows
        }
        #[cfg(not(windows))]
        {
            Self::Unix
        }
    }
}

/// Builds the `(program, args)` that starts an agent **Pane**.
///
/// With a resolved binary it is launched directly, except Windows batch shims (`.cmd`, `.bat`)
/// which must run through `cmd.exe`. Without one, a "not found" notice is shown and the user is
/// left in the default shell. `extra_args` follow the binary (after the path for a `.cmd` shim)
/// and are ignored by the not-found notices.
#[must_use]
pub fn agent_spawn_command(
    bin: Option<&Path>,
    default_shell: Option<&ShellOption>,
    display_name: &str,
    platform: SpawnPlatform,
    extra_args: &[String],
) -> (String, Vec<String>) {
    let install_command = agent_install_command(display_name, platform);
    match (platform, bin) {
        (SpawnPlatform::Unix, Some(bin)) => (bin.display().to_string(), extra_args.to_vec()),
        (SpawnPlatform::Unix, None) => {
            let shell_prog = default_shell.map_or_else(|| "/bin/sh".to_string(), |s| s.program.clone());
            let mut exec_args = vec![
                "-c".to_string(),
                format!(
                    "printf '\\033[33m{display_name} CLI not found. Install it with: {install_command}\\nThen restart Tony The Cat so it can refresh PATH.\\033[0m\\n'; exec \"$@\""
                ),
                "--".to_string(),
                shell_prog,
            ];
            if let Some(shell) = default_shell {
                exec_args.extend(shell.args.iter().cloned());
            }
            ("/bin/sh".into(), exec_args)
        }
        (SpawnPlatform::Windows, Some(bin)) => {
            let path = bin.display().to_string();
            let lower = path.to_ascii_lowercase();
            if lower.ends_with(".cmd") || lower.ends_with(".bat") {
                if path.contains(CMD_METACHARACTERS) {
                    return windows_notice(
                        default_shell,
                        &format!(
                            "{display_name} CLI found at {path}, but cmd.exe cannot run that path safely. Move it to a folder without & ^ % ( ) < > | ! characters."
                        ),
                        &format!("{display_name} CLI is installed in a folder whose name cmd.exe cannot run safely."),
                    );
                }
                let mut args = vec!["/C".to_string(), path];
                args.extend_from_slice(extra_args);
                ("cmd.exe".into(), args)
            } else {
                (path, extra_args.to_vec())
            }
        }
        (SpawnPlatform::Windows, None) => {
            let msg = format!("{display_name} CLI not found. Install it with: {install_command} then restart Tony The Cat to refresh PATH.");
            windows_notice(default_shell, &msg, &msg)
        }
    }
}

fn agent_install_command(agent: &str, platform: SpawnPlatform) -> &'static str {
    match (agent, platform) {
        ("Codex", _) => "npm install -g @openai/codex",
        ("OpenCode", _) => "npm install -g @opencode/cli",
        ("Ollama", SpawnPlatform::Windows) => "winget install Ollama.Ollama",
        ("Ollama", SpawnPlatform::Unix) => "curl -fsSL https://ollama.com/install.sh | sh",
        ("Claude", _) => "npm install -g @anthropic-ai/claude-code",
        ("Gemini", _) => "npm install -g @google/gemini-cli",
        _ => "install the CLI from its official website",
    }
}

fn terminal_path_env(resolver: &dyn ToolResolver) -> Vec<(String, String)> {
    let paths = resolver.search_path_dirs();
    if paths.is_empty() {
        return Vec::new();
    }
    std::env::join_paths(paths)
        .ok()
        .and_then(|path| path.into_string().ok())
        .map(|path| vec![("PATH".to_string(), path)])
        .unwrap_or_default()
}

/// Characters `cmd.exe /C` would strip, split on, or interpret inside a shim path.
const CMD_METACHARACTERS: [char; 10] = ['&', '^', '%', '(', ')', '<', '>', '|', '!', '"'];

/// Windows notice shell: PowerShell prints `pwsh_msg` (single-quoted, quotes doubled); `cmd.exe`
/// echoes `cmd_msg`, which must not contain anything cmd treats specially.
fn windows_notice(default_shell: Option<&ShellOption>, pwsh_msg: &str, cmd_msg: &str) -> (String, Vec<String>) {
    match default_shell {
        Some(s) if s.id == "pwsh" || s.id == "powershell" => (
            s.program.clone(),
            vec![
                "-NoLogo".into(),
                "-NoExit".into(),
                "-Command".into(),
                format!("Write-Host '{}' -ForegroundColor Yellow", pwsh_msg.replace('\'', "''")),
            ],
        ),
        _ => ("cmd.exe".into(), vec!["/K".into(), format!("echo {cmd_msg}")]),
    }
}

#[must_use]
pub fn detect_integrations(resolver: &dyn ToolResolver) -> Vec<IntegrationItem> {
    let specs = [
        ("code", "VS Code", &["code"][..]),
        ("kb", "kb Browser", &["kb"][..]),
        ("nvim", "Neovim", &["nvim"][..]),
        ("micro", "Micro Editor", &["micro"][..]),
        ("emulator", "Android Emulator", &["emulator"][..]),
        ("godot", "Godot", &["godot", "godot-mono"][..]),
    ];
    specs
        .into_iter()
        .map(|(id, name, cands)| {
            let resolved = resolver.resolve_binary(cands);
            IntegrationItem {
                id: id.to_string(),
                name: name.to_string(),
                command: resolved
                    .as_ref()
                    .map_or_else(|| id.to_string(), |p| p.display().to_string()),
                available: resolved.is_some(),
            }
        })
        .collect()
}

fn is_hidden_entry(name: &str, _meta: &fs::Metadata) -> bool {
    if name.starts_with('.') || name == "target" || name == "node_modules" {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt as _;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        if (_meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN) != 0 {
            return true;
        }
    }
    false
}

pub fn list_directory(dir: &Path, include_hidden: bool) -> anyhow::Result<Vec<DirEntryItem>> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir)? {
        let Ok(entry) = entry else {
            continue;
        };
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        // Follow symlinks with `fs::metadata` so symlinked directories open as directories;
        // fall back to `entry.metadata()` for broken symlinks, and skip vanished entries.
        let Ok(meta) = fs::metadata(&path).or_else(|_| entry.metadata()) else {
            continue;
        };
        let is_hidden = is_hidden_entry(name, &meta);
        if !include_hidden && is_hidden {
            continue;
        }
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        entries.push(DirEntryItem {
            name: name.to_string(),
            path,
            is_dir: meta.is_dir(),
            size_bytes: meta.len(),
            modified_ms,
            is_hidden,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[must_use]
pub fn read_git_branch(dir: &Path) -> Option<String> {
    let mut cur = Some(dir);
    while let Some(d) = cur {
        let dot_git = d.join(".git");
        let head = if dot_git.is_dir() {
            dot_git.join("HEAD")
        } else if dot_git.is_file() {
            // Worktrees and submodules store a `.git` file containing `gitdir: <path>`.
            let raw = fs::read_to_string(&dot_git).ok()?;
            let gitdir = raw.trim().strip_prefix("gitdir:")?.trim();
            let resolved = PathBuf::from(gitdir);
            let gitdir_path = if resolved.is_absolute() {
                resolved
            } else {
                d.join(resolved)
            };
            gitdir_path.join("HEAD")
        } else {
            cur = d.parent();
            continue;
        };
        if let Ok(raw) = fs::read_to_string(head) {
            let trimmed = raw.trim();
            if let Some(branch) = trimmed.strip_prefix("ref: refs/heads/") {
                return Some(branch.to_string());
            }
            return Some(trimmed.chars().take(7).collect());
        }
        cur = d.parent();
    }
    None
}

fn default_workspace_dir() -> PathBuf {
    if let Some(home) = dirs::home_dir() {
        let prog = home.join("Programming");
        if prog.is_dir() {
            return prog;
        }
        return home;
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn parse_seq_id(id: &str) -> Option<u64> {
    id.rsplit('-').next()?.parse().ok()
}

fn reorder_panes(panes: &mut Vec<DesktopPane>, order: &[String]) {
    let mut remaining = std::mem::take(panes);
    let mut reordered = Vec::with_capacity(remaining.len());
    for id in order {
        if let Some(pos) = remaining.iter().position(|p| p.id == *id) {
            reordered.push(remaining.remove(pos));
        }
    }
    reordered.extend(remaining);
    *panes = reordered;
}

fn prune_pane_from_tree(node: LayoutNode, pane_id: &str) -> Option<LayoutNode> {
    match node {
        LayoutNode::Leaf { pane_id: id } => (id != pane_id).then_some(LayoutNode::Leaf { pane_id: id }),
        LayoutNode::Split {
            axis,
            ratio_bp,
            first,
            second,
        } => {
            let left = prune_pane_from_tree(*first, pane_id);
            let right = prune_pane_from_tree(*second, pane_id);
            match (left, right) {
                (Some(a), Some(b)) => Some(LayoutNode::Split {
                    axis,
                    ratio_bp,
                    first: Box::new(a),
                    second: Box::new(b),
                }),
                (Some(child), None) | (None, Some(child)) => Some(child),
                (None, None) => None,
            }
        }
    }
}

fn swap_panes_in_tree(node: &mut LayoutNode, a: &str, b: &str) {
    match node {
        LayoutNode::Leaf { pane_id } => {
            if pane_id == a {
                *pane_id = b.to_string();
            } else if pane_id == b {
                *pane_id = a.to_string();
            }
        }
        LayoutNode::Split { first, second, .. } => {
            swap_panes_in_tree(first, a, b);
            swap_panes_in_tree(second, a, b);
        }
    }
}

#[must_use]
pub fn system_tool_resolver() -> SystemToolResolver {
    SystemToolResolver::new()
}

#[cfg(test)]
mod agent_spawn_tests {
    use super::*;

    fn shell(id: &str, program: &str) -> ShellOption {
        ShellOption {
            id: id.into(),
            name: id.into(),
            program: program.into(),
            args: vec![],
            is_default: true,
        }
    }

    #[test]
    fn terminal_path_contains_resolver_discovery_directories() {
        // A real path of this platform: `:` separates PATH entries on Linux.
        let dir = tempfile::tempdir().unwrap();
        let discovered = dir.path().join(".opencode").join("bin");
        let resolver = SystemToolResolver::with_paths_and_env(
            vec![discovered.clone()],
            HashMap::new(),
        );
        assert_eq!(
            terminal_path_env(&resolver),
            vec![("PATH".to_string(), discovered.to_string_lossy().into_owned())]
        );
    }

    #[test]
    fn unix_found_runs_binary_directly() {
        let (p, a) = agent_spawn_command(
            Some(Path::new("/usr/bin/claude")),
            Some(&shell("zsh", "/usr/bin/zsh")),
            "Claude",
            SpawnPlatform::Unix,
            &[],
        );
        assert_eq!(p, "/usr/bin/claude");
        assert!(a.is_empty());
    }

    #[test]
    fn unix_missing_prints_notice_then_execs_default_shell() {
        let (p, a) = agent_spawn_command(None, Some(&shell("zsh", "/usr/bin/zsh")), "Claude", SpawnPlatform::Unix, &[]);
        assert_eq!(p, "/bin/sh");
        assert_eq!(
            a,
            vec![
                "-c".to_string(),
                "printf '\\033[33mClaude CLI not found. Install it with: npm install -g @anthropic-ai/claude-code\\nThen restart Tony The Cat so it can refresh PATH.\\033[0m\\n'; exec \"$@\"".to_string(),
                "--".to_string(),
                "/usr/bin/zsh".to_string(),
            ]
        );
    }

    #[test]
    fn unix_missing_without_shells_uses_bin_sh() {
        let (_, a) = agent_spawn_command(None, None, "Codex", SpawnPlatform::Unix, &[]);
        assert_eq!(a[2], "--", "{a:?}");
        assert_eq!(a[3], "/bin/sh", "{a:?}");
    }

    #[test]
    fn windows_cmd_shim_runs_through_cmd_exe() {
        let path = r"C:\Users\Jane Doe\AppData\Roaming\npm\claude.cmd";
        let (p, a) = agent_spawn_command(Some(Path::new(path)), None, "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!(p, "cmd.exe");
        assert_eq!(a, vec!["/C".to_string(), path.to_string()]);
    }

    #[test]
    fn windows_uppercase_cmd_shim_runs_through_cmd_exe() {
        let path = r"C:\npm\CLAUDE.CMD";
        let (p, a) = agent_spawn_command(Some(Path::new(path)), None, "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!(p, "cmd.exe");
        assert_eq!(a, vec!["/C".to_string(), path.to_string()]);
    }

    #[test]
    fn windows_bat_shim_runs_through_cmd_exe() {
        let path = r"C:\tools\codex.bat";
        let (p, a) = agent_spawn_command(Some(Path::new(path)), None, "Codex", SpawnPlatform::Windows, &[]);
        assert_eq!(p, "cmd.exe");
        assert_eq!(a, vec!["/C".to_string(), path.to_string()]);
    }

    #[test]
    fn windows_exe_runs_directly() {
        let path = r"C:\tools\claude.exe";
        let (p, a) = agent_spawn_command(Some(Path::new(path)), None, "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!(p, path);
        assert!(a.is_empty());
    }

    #[test]
    fn windows_missing_with_pwsh_default() {
        let (p, a) = agent_spawn_command(None, Some(&shell("pwsh", "pwsh.exe")), "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!(p, "pwsh.exe");
        assert_eq!(
            a,
            vec![
                "-NoLogo".to_string(),
                "-NoExit".to_string(),
                "-Command".to_string(),
                "Write-Host 'Claude CLI not found. Install it with: npm install -g @anthropic-ai/claude-code then restart Tony The Cat to refresh PATH.' -ForegroundColor Yellow".to_string()
            ]
        );
    }

    #[test]
    fn windows_missing_with_powershell_default() {
        let (p, a) = agent_spawn_command(
            None,
            Some(&shell("powershell", "powershell.exe")),
            "Codex",
            SpawnPlatform::Windows,
            &[],
        );
        assert_eq!(p, "powershell.exe");
        assert_eq!(a[0], "-NoLogo");
        assert_eq!(a[3], "Write-Host 'Codex CLI not found. Install it with: npm install -g @openai/codex then restart Tony The Cat to refresh PATH.' -ForegroundColor Yellow");
    }

    #[test]
    fn windows_missing_with_cmd_default_or_no_shells() {
        let expected = vec!["/K".to_string(), "echo Claude CLI not found. Install it with: npm install -g @anthropic-ai/claude-code then restart Tony The Cat to refresh PATH.".to_string()];
        let (p, a) = agent_spawn_command(None, Some(&shell("cmd", "cmd.exe")), "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!((p.as_str(), &a), ("cmd.exe", &expected));
        let (p, a) = agent_spawn_command(None, None, "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!((p.as_str(), &a), ("cmd.exe", &expected));
    }

    #[test]
    fn windows_cmd_shim_with_metacharacter_path_never_uses_cmd_exe() {
        for ch in ['&', '^', '%', '(', ')', '<', '>', '|', '!', '"'] {
            let path = format!(r"C:\Users\a{ch}b\npm\claude.cmd");
            let (p, a) = agent_spawn_command(
                Some(Path::new(&path)),
                Some(&shell("pwsh", "pwsh.exe")),
                "Claude",
                SpawnPlatform::Windows,
            &[],
        );
            assert_eq!(p, "pwsh.exe", "char {ch}");
            assert!(!a.iter().any(|x| x == "/C"), "char {ch}: {a:?}");
            assert!(a[3].contains("cmd.exe cannot run that path safely"), "char {ch}: {a:?}");
            let (p, a) = agent_spawn_command(Some(Path::new(&path)), None, "Claude", SpawnPlatform::Windows, &[]);
            assert_eq!(p, "cmd.exe", "char {ch}");
            assert_eq!(a[0], "/K", "char {ch}: {a:?}");
            assert_eq!(
                a[1],
                "echo Claude CLI is installed in a folder whose name cmd.exe cannot run safely.",
                "char {ch}"
            );
            assert!(!a[1].contains(ch), "char {ch}: {a:?}");
        }
    }

    #[test]
    fn windows_bat_shim_with_metacharacter_path_falls_back() {
        let (p, a) = agent_spawn_command(
            Some(Path::new(r"C:\a&b\codex.bat")),
            Some(&shell("pwsh", "pwsh.exe")),
            "Codex",
            SpawnPlatform::Windows,
            &[],
        );
        assert_eq!(p, "pwsh.exe");
        assert_eq!(
            a[3],
            "Write-Host 'Codex CLI found at C:\\a&b\\codex.bat, but cmd.exe cannot run that path safely. Move it to a folder without & ^ % ( ) < > | ! characters.' -ForegroundColor Yellow"
        );
    }

    #[test]
    fn windows_pwsh_fallback_escapes_single_quotes_in_path() {
        let (_, a) = agent_spawn_command(
            Some(Path::new(r"C:\O'Neil&co\claude.cmd")),
            Some(&shell("pwsh", "pwsh.exe")),
            "Claude",
            SpawnPlatform::Windows,
            &[],
        );
        assert!(a[3].contains(r"C:\O''Neil&co\claude.cmd"), "{a:?}");
        assert!(a[3].starts_with("Write-Host '"), "{a:?}");
    }

    #[test]
    fn windows_cmd_shim_with_only_spaces_still_uses_cmd_exe() {
        let path = r"C:\Program Files\my tools\claude.cmd";
        let (p, a) = agent_spawn_command(Some(Path::new(path)), None, "Claude", SpawnPlatform::Windows, &[]);
        assert_eq!(p, "cmd.exe");
        assert_eq!(a, vec!["/C".to_string(), path.to_string()]);
    }

    #[test]
    fn windows_cmd_shim_appends_args_after_path() {
        let path = r"C:\npm\claude.cmd";
        let extra = vec!["--resume".to_string(), "u-1".to_string()];
        let (p, a) = agent_spawn_command(Some(Path::new(path)), None, "Claude", SpawnPlatform::Windows, &extra);
        assert_eq!(p, "cmd.exe");
        assert_eq!(a, vec!["/C".to_string(), path.to_string(), "--resume".to_string(), "u-1".to_string()]);
    }

    #[test]
    fn windows_exe_and_unix_get_extra_args() {
        let extra = vec!["--session-id".to_string(), "u-2".to_string()];
        let (p, a) = agent_spawn_command(
            Some(Path::new(r"C:\tools\claude.exe")),
            None,
            "Claude",
            SpawnPlatform::Windows,
            &extra,
        );
        assert_eq!(p, r"C:\tools\claude.exe");
        assert_eq!(a, extra);
        let (p, a) = agent_spawn_command(
            Some(Path::new("/usr/bin/claude")),
            None,
            "Claude",
            SpawnPlatform::Unix,
            &extra,
        );
        assert_eq!(p, "/usr/bin/claude");
        assert_eq!(a, extra);
    }

    #[test]
    fn not_found_notice_ignores_extra_args() {
        let extra = vec!["--resume".to_string(), "u-3".to_string()];
        let (_, with) = agent_spawn_command(None, None, "Claude", SpawnPlatform::Unix, &extra);
        let (_, without) = agent_spawn_command(None, None, "Claude", SpawnPlatform::Unix, &[]);
        assert_eq!(with, without);
        let (_, opencode) = agent_spawn_command(None, None, "OpenCode", SpawnPlatform::Unix, &[]);
        assert!(opencode[1].contains("npm install -g @opencode/cli"));
        assert!(opencode[1].contains("restart Tony The Cat"));
        let (_, ollama) = agent_spawn_command(None, None, "Ollama", SpawnPlatform::Unix, &[]);
        assert!(ollama[1].contains("curl -fsSL https://ollama.com/install.sh | sh"));
    }
}

#[cfg(test)]
mod session_tests {
    use super::*;
    use std::sync::Mutex;
    use tempfile::tempdir;

    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn with_config_dir<T>(dir: &Path, f: impl FnOnce() -> T) -> T {
        let _guard = ENV_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let prev = std::env::var_os("CLAUDE_CONFIG_DIR");
        // SAFETY: serialized by ENV_LOCK; no other test in this module touches the variable.
        unsafe { std::env::set_var("CLAUDE_CONFIG_DIR", dir) };
        let out = f();
        match prev {
            Some(v) => unsafe { std::env::set_var("CLAUDE_CONFIG_DIR", v) },
            None => unsafe { std::env::remove_var("CLAUDE_CONFIG_DIR") },
        }
        out
    }

    #[test]
    fn claude_args_use_session_id_without_transcript() {
        assert_eq!(claude_session_args("abc", false), vec!["--session-id", "abc"]);
    }

    #[test]
    fn claude_args_resume_with_transcript() {
        assert_eq!(claude_session_args("abc", true), vec!["--resume", "abc"]);
    }

    #[test]
    fn transcript_lookup_scans_project_dirs() {
        let dir = tempdir().unwrap();
        let proj = dir.path().join("projects").join("x");
        fs::create_dir_all(&proj).unwrap();
        fs::write(proj.join("sess-1.jsonl"), "{}").unwrap();
        with_config_dir(dir.path(), || {
            assert!(claude_transcript_exists("sess-1"));
            assert!(!claude_transcript_exists("sess-2"));
        });
    }

    fn manager_with_panes(dir: &Path) -> (CockpitManager, WorkspaceConfigStore, String) {
        let store = WorkspaceConfigStore::new(dir.join("workspaces.toml"));
        let mut mgr = CockpitManager::load(store.clone()).unwrap();
        let work = dir.join("work");
        fs::create_dir_all(&work).unwrap();
        let ws = mgr.create_workspace(&work, None).unwrap();
        (mgr, store, ws.id)
    }

    #[test]
    fn ensure_agent_session_id_assigns_once_and_persists() {
        let dir = tempdir().unwrap();
        let (mut mgr, store, ws_id) = manager_with_panes(dir.path());
        let (pane, _) = mgr
            .open_or_focus_pane(&ws_id, PaneKind::Agent { agent: AgentKind::Claude }, false, None)
            .unwrap();
        let id = mgr.ensure_agent_session_id(&pane.id).expect("claude gets an id");
        assert_eq!(mgr.ensure_agent_session_id(&pane.id), Some(id.clone()));
        let reloaded = CockpitManager::load(store).unwrap();
        let (_, p) = reloaded.find_pane(&pane.id).unwrap();
        assert_eq!(p.agent_session_id.as_deref(), Some(id.as_str()));
    }

    #[test]
    fn non_claude_panes_get_no_session_id() {
        let dir = tempdir().unwrap();
        let (mut mgr, _store, ws_id) = manager_with_panes(dir.path());
        let (g, _) = mgr
            .open_or_focus_pane(&ws_id, PaneKind::Agent { agent: AgentKind::Gemini }, false, None)
            .unwrap();
        let (c, _) = mgr
            .open_or_focus_pane(&ws_id, PaneKind::Agent { agent: AgentKind::Codex }, false, None)
            .unwrap();
        let shell_id = mgr.workspaces()[0].panes[0].id.clone();
        assert_eq!(mgr.ensure_agent_session_id(&g.id), None);
        assert_eq!(mgr.ensure_agent_session_id(&c.id), None);
        assert_eq!(mgr.ensure_agent_session_id(&shell_id), None);
    }

    #[test]
    fn legacy_config_without_session_id_loads() {
        let dir = tempdir().unwrap();
        let work = dir.path().join("work");
        fs::create_dir_all(&work).unwrap();
        let cfg = dir.path().join("workspaces.toml");
        let toml = format!(
            "active_workspace_id = \"ws-1\"

[[workspaces]]
id = \"ws-1\"
name = \"w\"
root_dir = {:?}
layout = \"split70_30\"

[[workspaces.panes]]
id = \"pane-1\"
title = \"Claude\"
role = \"claude\"
",
            work.display().to_string()
        );
        fs::write(&cfg, toml).unwrap();
        let mgr = CockpitManager::load(WorkspaceConfigStore::new(&cfg)).unwrap();
        let (_, p) = mgr.find_pane("pane-1").expect("pane loads");
        assert_eq!(p.agent_session_id, None);
    }

    #[test]
    fn resuming_requires_id_and_transcript() {
        let dir = tempdir().unwrap();
        let cfgdir = tempdir().unwrap();
        let (mut mgr, _store, ws_id) = manager_with_panes(dir.path());
        let (pane, _) = mgr
            .open_or_focus_pane(&ws_id, PaneKind::Agent { agent: AgentKind::Claude }, false, None)
            .unwrap();
        with_config_dir(cfgdir.path(), || {
            assert!(!mgr.is_resuming_agent(&pane.id));
            let id = mgr.ensure_agent_session_id(&pane.id).unwrap();
            assert!(!mgr.is_resuming_agent(&pane.id), "id but no transcript");
            let proj = cfgdir.path().join("projects").join("p");
            fs::create_dir_all(&proj).unwrap();
            fs::write(proj.join(format!("{id}.jsonl")), "{}").unwrap();
            assert!(mgr.is_resuming_agent(&pane.id));
        });
    }

    #[test]
    fn reorder_and_appearance_persist_across_reload() {
        let dir = tempdir().unwrap();
        let cfg = dir.path().join("workspaces.toml");
        let w1 = dir.path().join("alpha");
        let w2 = dir.path().join("beta");
        let w3 = dir.path().join("gamma");
        fs::create_dir_all(&w1).unwrap();
        fs::create_dir_all(&w2).unwrap();
        fs::create_dir_all(&w3).unwrap();

        let mut mgr = CockpitManager::load(WorkspaceConfigStore::new(&cfg)).unwrap();
        let id1 = mgr.create_workspace(&w1, Some("Alpha")).unwrap().id;
        let id2 = mgr.create_workspace(&w2, Some("Beta")).unwrap().id;
        let id3 = mgr.create_workspace(&w3, Some("Gamma")).unwrap().id;

        mgr.update_workspace_appearance(&id2, Some("cat".into()), Some("emerald".into()))
            .unwrap();
        mgr.reorder_workspaces(&[id3.clone(), id1.clone(), id2.clone()])
            .unwrap();

        let reloaded = CockpitManager::load(WorkspaceConfigStore::new(&cfg)).unwrap();
        assert_eq!(reloaded.active_workspace_id(), None);
        let ids: Vec<&str> = reloaded.workspaces().iter().map(|w| w.id.as_str()).collect();
        assert_eq!(&ids[..3], &[id3.as_str(), id1.as_str(), id2.as_str()]);
        let beta = reloaded.workspaces().iter().find(|w| w.id == id2).unwrap();
        assert_eq!(beta.icon.as_deref(), Some("cat"));
        assert_eq!(beta.color.as_deref(), Some("emerald"));

        // next_awake_workspace_id skips asleep workspaces and returns None when all others are asleep
        let mut asleep = std::collections::HashSet::new();
        asleep.insert(id1.clone());
        assert_eq!(reloaded.next_awake_workspace_id(&id3, &asleep), Some(id2.clone()));
        asleep.insert(id2.clone());
        asleep.insert("ws-1".to_string());
        assert_eq!(reloaded.next_awake_workspace_id(&id3, &asleep), None);
    }
}

fn sanitize_appearance_token(raw: Option<String>) -> Option<String> {
    let trimmed = raw?.trim().to_string();
    if trimmed.is_empty() || trimmed.len() > 40 {
        return None;
    }
    if trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '#')
    {
        Some(trimmed)
    } else {
        None
    }
}
