import type { LucideIcon } from "lucide-react";
import {
  Anchor,
  Apple,
  BarChart3,
  Beer,
  Bell,
  Bike,
  Bird,
  Bookmark,
  BookOpen,
  Bot,
  Braces,
  Briefcase,
  Bug,
  Building2,
  Cake,
  Calendar,
  Camera,
  Car,
  Cat,
  Cherry,
  CircuitBoard,
  ClipboardList,
  Cloud,
  Code2,
  Coffee,
  Coins,
  Compass,
  Container,
  Cookie,
  Cpu,
  CreditCard,
  Croissant,
  Crown,
  Database,
  Dog,
  Feather,
  FileText,
  Film,
  Fish,
  Flame,
  FlaskConical,
  Flower2,
  Folder,
  FolderGit2,
  Gamepad2,
  Gauge,
  Gem,
  GitBranch,
  Globe,
  Hammer,
  HardDrive,
  Headphones,
  Heart,
  Home,
  IceCreamCone,
  Inbox,
  Kanban,
  Key,
  Landmark,
  Layers,
  Leaf,
  Lock,
  Magnet,
  Map as MapIcon,
  Microscope,
  Moon,
  Mountain,
  Music,
  Package,
  Palette,
  PawPrint,
  Pizza,
  Plane,
  Presentation,
  Rabbit,
  Rocket,
  Server,
  Shell,
  Shield,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Snail,
  Snowflake,
  Soup,
  Sparkles,
  Squirrel,
  Star,
  Sun,
  Target,
  Terminal,
  TrainFront,
  Trees,
  TrendingUp,
  Truck,
  Turtle,
  Utensils,
  Wallet,
  Waves,
  Wifi,
  Wine,
  Worm,
  Wrench,
  Zap,
} from "lucide-react";
import type { DesktopWorkspace } from "../types";

export type WorkspaceIconCategory =
  | "tech"
  | "work"
  | "animals"
  | "food"
  | "nature"
  | "creative"
  | "tools"
  | "travel";

export interface WorkspaceIconEntry {
  id: string;
  label: string;
  category: WorkspaceIconCategory;
  keywords: string;
  Icon: LucideIcon;
}

export const WORKSPACE_ICON_CATEGORIES: {
  id: "all" | WorkspaceIconCategory;
  label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "tech", label: "Tech" },
  { id: "work", label: "Work" },
  { id: "animals", label: "Animals" },
  { id: "food", label: "Food" },
  { id: "nature", label: "Nature" },
  { id: "creative", label: "Creative" },
  { id: "tools", label: "Tools" },
  { id: "travel", label: "Travel" },
];

export const WORKSPACE_ICONS: WorkspaceIconEntry[] = [
  // Tech (16)
  { id: "terminal", label: "Terminal", category: "tech", keywords: "shell cli bash zsh console", Icon: Terminal },
  { id: "code", label: "Code", category: "tech", keywords: "dev programming typescript rust", Icon: Code2 },
  { id: "cpu", label: "CPU", category: "tech", keywords: "chip hardware processor system", Icon: Cpu },
  { id: "database", label: "Database", category: "tech", keywords: "sql postgres sqlite storage data", Icon: Database },
  { id: "server", label: "Server", category: "tech", keywords: "backend host infra cluster", Icon: Server },
  { id: "cloud", label: "Cloud", category: "tech", keywords: "aws gcp deploy k8s", Icon: Cloud },
  { id: "globe", label: "Web", category: "tech", keywords: "internet browser site frontend", Icon: Globe },
  { id: "bot", label: "AI Bot", category: "tech", keywords: "agent llm claude gemini codex", Icon: Bot },
  { id: "braces", label: "API / JSON", category: "tech", keywords: "schema braces json rest graphql", Icon: Braces },
  { id: "git-branch", label: "Git Branch", category: "tech", keywords: "repo version control git", Icon: GitBranch },
  { id: "bug", label: "Debug", category: "tech", keywords: "issue test qa fix", Icon: Bug },
  { id: "container", label: "Container", category: "tech", keywords: "docker podman box devops", Icon: Container },
  { id: "circuit", label: "Circuit", category: "tech", keywords: "embedded iot electronics", Icon: CircuitBoard },
  { id: "wifi", label: "Network", category: "tech", keywords: "wireless socket net", Icon: Wifi },
  { id: "hard-drive", label: "Storage", category: "tech", keywords: "disk drive backup", Icon: HardDrive },
  { id: "smartphone", label: "Mobile", category: "tech", keywords: "ios android app phone", Icon: Smartphone },

  // Work (16)
  { id: "folder", label: "Folder", category: "work", keywords: "default directory project", Icon: Folder },
  { id: "folder-git", label: "Repo", category: "work", keywords: "git folder project", Icon: FolderGit2 },
  { id: "briefcase", label: "Work", category: "work", keywords: "job office client business", Icon: Briefcase },
  { id: "rocket", label: "Launch", category: "work", keywords: "startup ship release deploy", Icon: Rocket },
  { id: "target", label: "Goal", category: "work", keywords: "focus okr sprint milestone", Icon: Target },
  { id: "layers", label: "Stack", category: "work", keywords: "architecture design layers", Icon: Layers },
  { id: "kanban", label: "Board", category: "work", keywords: "tasks tickets sprint agile", Icon: Kanban },
  { id: "file-text", label: "Docs", category: "work", keywords: "notes spec markdown write", Icon: FileText },
  { id: "book-open", label: "Knowledge", category: "work", keywords: "wiki docs learn study", Icon: BookOpen },
  { id: "clipboard", label: "Checklist", category: "work", keywords: "todo tasks plan", Icon: ClipboardList },
  { id: "bar-chart", label: "Analytics", category: "work", keywords: "metrics stats dashboard", Icon: BarChart3 },
  { id: "trending-up", label: "Growth", category: "work", keywords: "kpi revenue chart", Icon: TrendingUp },
  { id: "building", label: "Company", category: "work", keywords: "enterprise org office", Icon: Building2 },
  { id: "presentation", label: "Deck", category: "work", keywords: "slides demo pitch", Icon: Presentation },
  { id: "calendar", label: "Schedule", category: "work", keywords: "plan dates roadmap", Icon: Calendar },
  { id: "inbox", label: "Inbox", category: "work", keywords: "triage queue mail", Icon: Inbox },

  // Animals (12)
  { id: "cat", label: "Cat", category: "animals", keywords: "tony kitty feline pet", Icon: Cat },
  { id: "dog", label: "Dog", category: "animals", keywords: "puppy pet canine", Icon: Dog },
  { id: "bird", label: "Bird", category: "animals", keywords: "fly swift wing", Icon: Bird },
  { id: "fish", label: "Fish", category: "animals", keywords: "ocean swim sea", Icon: Fish },
  { id: "rabbit", label: "Rabbit", category: "animals", keywords: "bunny fast hop", Icon: Rabbit },
  { id: "squirrel", label: "Squirrel", category: "animals", keywords: "forest nut agile", Icon: Squirrel },
  { id: "turtle", label: "Turtle", category: "animals", keywords: "shell slow steady", Icon: Turtle },
  { id: "paw", label: "Paw", category: "animals", keywords: "pet animal tracks", Icon: PawPrint },
  { id: "feather", label: "Feather", category: "animals", keywords: "light quill bird", Icon: Feather },
  { id: "shell", label: "Shell", category: "animals", keywords: "sea beach ocean", Icon: Shell },
  { id: "snail", label: "Snail", category: "animals", keywords: "spiral calm", Icon: Snail },
  { id: "worm", label: "Worm", category: "animals", keywords: "garden earth", Icon: Worm },

  // Food (12)
  { id: "coffee", label: "Coffee", category: "food", keywords: "cafe espresso morning break", Icon: Coffee },
  { id: "pizza", label: "Pizza", category: "food", keywords: "slice dinner party", Icon: Pizza },
  { id: "utensils", label: "Dining", category: "food", keywords: "restaurant meal kitchen", Icon: Utensils },
  { id: "apple", label: "Apple", category: "food", keywords: "fruit snack healthy", Icon: Apple },
  { id: "cherry", label: "Cherry", category: "food", keywords: "fruit berry sweet", Icon: Cherry },
  { id: "cake", label: "Cake", category: "food", keywords: "birthday dessert celebration", Icon: Cake },
  { id: "cookie", label: "Cookie", category: "food", keywords: "snack web biscuit", Icon: Cookie },
  { id: "ice-cream", label: "Ice Cream", category: "food", keywords: "dessert cold summer", Icon: IceCreamCone },
  { id: "croissant", label: "Bakery", category: "food", keywords: "breakfast pastry french", Icon: Croissant },
  { id: "wine", label: "Wine", category: "food", keywords: "drink evening glass", Icon: Wine },
  { id: "beer", label: "Beer", category: "food", keywords: "brew pub drink", Icon: Beer },
  { id: "soup", label: "Soup", category: "food", keywords: "ramen bowl warm", Icon: Soup },

  // Nature (12)
  { id: "flame", label: "Flame", category: "nature", keywords: "fire hot streak urgent", Icon: Flame },
  { id: "zap", label: "Bolt", category: "nature", keywords: "fast lightning power energy", Icon: Zap },
  { id: "sun", label: "Sun", category: "nature", keywords: "daylight bright warm", Icon: Sun },
  { id: "moon", label: "Moon", category: "nature", keywords: "night dark sleep", Icon: Moon },
  { id: "star", label: "Star", category: "nature", keywords: "favorite featured top", Icon: Star },
  { id: "sparkles", label: "Sparkles", category: "nature", keywords: "ai magic polish", Icon: Sparkles },
  { id: "leaf", label: "Leaf", category: "nature", keywords: "green eco plant", Icon: Leaf },
  { id: "trees", label: "Forest", category: "nature", keywords: "wood nature park", Icon: Trees },
  { id: "flower", label: "Flower", category: "nature", keywords: "bloom garden spring", Icon: Flower2 },
  { id: "mountain", label: "Mountain", category: "nature", keywords: "peak summit climb", Icon: Mountain },
  { id: "waves", label: "Waves", category: "nature", keywords: "ocean water flow", Icon: Waves },
  { id: "snowflake", label: "Snow", category: "nature", keywords: "cold winter freeze", Icon: Snowflake },

  // Creative (12)
  { id: "palette", label: "Design", category: "creative", keywords: "art ui ux color", Icon: Palette },
  { id: "music", label: "Music", category: "creative", keywords: "audio sound synth", Icon: Music },
  { id: "headphones", label: "Audio", category: "creative", keywords: "podcast focus listen", Icon: Headphones },
  { id: "camera", label: "Photo", category: "creative", keywords: "image capture media", Icon: Camera },
  { id: "film", label: "Video", category: "creative", keywords: "movie cinema edit", Icon: Film },
  { id: "gamepad", label: "Gaming", category: "creative", keywords: "game play engine", Icon: Gamepad2 },
  { id: "compass", label: "Explore", category: "creative", keywords: "navigate discover", Icon: Compass },
  { id: "map", label: "Map", category: "creative", keywords: "geo route location", Icon: MapIcon },
  { id: "anchor", label: "Anchor", category: "creative", keywords: "stable dock harbor", Icon: Anchor },
  { id: "crown", label: "Crown", category: "creative", keywords: "king vip main primary", Icon: Crown },
  { id: "gem", label: "Gem", category: "creative", keywords: "ruby crystal treasure", Icon: Gem },
  { id: "heart", label: "Heart", category: "creative", keywords: "love favorite health", Icon: Heart },

  // Tools (12)
  { id: "wrench", label: "Wrench", category: "tools", keywords: "fix config utility", Icon: Wrench },
  { id: "hammer", label: "Build", category: "tools", keywords: "craft compile make", Icon: Hammer },
  { id: "key", label: "Keys", category: "tools", keywords: "auth ssh secrets", Icon: Key },
  { id: "lock", label: "Private", category: "tools", keywords: "secure vault encrypt", Icon: Lock },
  { id: "shield", label: "Security", category: "tools", keywords: "guard protect audit", Icon: Shield },
  { id: "magnet", label: "Magnet", category: "tools", keywords: "attract pull", Icon: Magnet },
  { id: "microscope", label: "Research", category: "tools", keywords: "science inspect lab", Icon: Microscope },
  { id: "flask", label: "Lab", category: "tools", keywords: "experiment prototype sandbox", Icon: FlaskConical },
  { id: "gauge", label: "Perf", category: "tools", keywords: "speed benchmark telemetry", Icon: Gauge },
  { id: "sliders", label: "Config", category: "tools", keywords: "settings tune options", Icon: SlidersHorizontal },
  { id: "bell", label: "Alerts", category: "tools", keywords: "notify monitor ops", Icon: Bell },
  { id: "bookmark", label: "Saved", category: "tools", keywords: "pin reading reference", Icon: Bookmark },

  // Travel & Finance (12)
  { id: "wallet", label: "Finance", category: "travel", keywords: "money budget billing", Icon: Wallet },
  { id: "credit-card", label: "Payments", category: "travel", keywords: "stripe checkout card", Icon: CreditCard },
  { id: "coins", label: "Crypto / Coins", category: "travel", keywords: "tokens currency finance", Icon: Coins },
  { id: "shopping-bag", label: "Store", category: "travel", keywords: "ecommerce shop retail", Icon: ShoppingBag },
  { id: "plane", label: "Travel", category: "travel", keywords: "flight trip remote", Icon: Plane },
  { id: "car", label: "Auto", category: "travel", keywords: "drive vehicle", Icon: Car },
  { id: "train", label: "Transit", category: "travel", keywords: "rail commute", Icon: TrainFront },
  { id: "bike", label: "Bike", category: "travel", keywords: "cycle fitness", Icon: Bike },
  { id: "home", label: "Home", category: "travel", keywords: "personal dotfiles local", Icon: Home },
  { id: "landmark", label: "Bank / Gov", category: "travel", keywords: "institution legal", Icon: Landmark },
  { id: "package", label: "Package", category: "travel", keywords: "npm crate release ship", Icon: Package },
  { id: "truck", label: "Logistics", category: "travel", keywords: "delivery pipeline", Icon: Truck },
];

const ICON_BY_ID = new Map<string, WorkspaceIconEntry>(
  WORKSPACE_ICONS.map((entry) => [entry.id, entry])
);

export function getWorkspaceIconComponent(iconId?: string | null): LucideIcon {
  if (!iconId) return Folder;
  return ICON_BY_ID.get(iconId)?.Icon ?? Folder;
}

export interface WorkspaceColorSwatch {
  id: string;
  label: string;
  /** High-contrast foreground used on dark backgrounds */
  darkFg: string;
  /** High-contrast foreground used on light backgrounds */
  lightFg: string;
  /** Soft translucent surface behind the icon badge */
  softBg: string;
  /** Subtle border tint for active badges */
  borderTint: string;
}

export const WORKSPACE_COLORS: WorkspaceColorSwatch[] = [
  {
    id: "blue",
    label: "Cobalt Blue",
    darkFg: "#60a5fa",
    lightFg: "#2563eb",
    softBg: "rgba(59, 130, 246, 0.16)",
    borderTint: "rgba(59, 130, 246, 0.36)",
  },
  {
    id: "indigo",
    label: "Indigo",
    darkFg: "#818cf8",
    lightFg: "#4f46e5",
    softBg: "rgba(99, 102, 241, 0.16)",
    borderTint: "rgba(99, 102, 241, 0.36)",
  },
  {
    id: "violet",
    label: "Violet",
    darkFg: "#a78bfa",
    lightFg: "#7c3aed",
    softBg: "rgba(139, 92, 246, 0.16)",
    borderTint: "rgba(139, 92, 246, 0.36)",
  },
  {
    id: "pink",
    label: "Pink",
    darkFg: "#f472b6",
    lightFg: "#db2777",
    softBg: "rgba(236, 72, 153, 0.16)",
    borderTint: "rgba(236, 72, 153, 0.36)",
  },
  {
    id: "rose",
    label: "Rose",
    darkFg: "#fb7185",
    lightFg: "#e11d48",
    softBg: "rgba(244, 63, 94, 0.16)",
    borderTint: "rgba(244, 63, 94, 0.36)",
  },
  {
    id: "coral",
    label: "Coral",
    darkFg: "#fb923c",
    lightFg: "#ea580c",
    softBg: "rgba(249, 115, 22, 0.16)",
    borderTint: "rgba(249, 115, 22, 0.36)",
  },
  {
    id: "amber",
    label: "Amber",
    darkFg: "#fbbf24",
    lightFg: "#d97706",
    softBg: "rgba(245, 158, 11, 0.16)",
    borderTint: "rgba(245, 158, 11, 0.36)",
  },
  {
    id: "lime",
    label: "Lime",
    darkFg: "#a3e635",
    lightFg: "#65a30d",
    softBg: "rgba(132, 204, 22, 0.16)",
    borderTint: "rgba(132, 204, 22, 0.36)",
  },
  {
    id: "emerald",
    label: "Emerald",
    darkFg: "#34d399",
    lightFg: "#059669",
    softBg: "rgba(16, 185, 129, 0.16)",
    borderTint: "rgba(16, 185, 129, 0.36)",
  },
  {
    id: "teal",
    label: "Teal",
    darkFg: "#2dd4bf",
    lightFg: "#0d9488",
    softBg: "rgba(20, 184, 166, 0.16)",
    borderTint: "rgba(20, 184, 166, 0.36)",
  },
  {
    id: "cyan",
    label: "Cyan",
    darkFg: "#22d3ee",
    lightFg: "#0891b2",
    softBg: "rgba(6, 182, 212, 0.16)",
    borderTint: "rgba(6, 182, 212, 0.36)",
  },
  {
    id: "slate",
    label: "Slate",
    darkFg: "#cbd5e1",
    lightFg: "#475569",
    softBg: "rgba(148, 163, 184, 0.16)",
    borderTint: "rgba(148, 163, 184, 0.34)",
  },
];

const COLOR_BY_ID = new Map<string, WorkspaceColorSwatch>(
  WORKSPACE_COLORS.map((swatch) => [swatch.id, swatch])
);

export function getWorkspaceColorSwatch(colorId?: string | null): WorkspaceColorSwatch | null {
  if (!colorId) return null;
  return COLOR_BY_ID.get(colorId) ?? null;
}

export type WorkspaceActivityState = "active" | "idle" | "inactive";

export function resolveWorkspaceActivityState(
  workspaceId: string,
  activeWorkspaceId: string | null,
  asleepWorkspaceIds?: ReadonlySet<string>
): WorkspaceActivityState {
  if (workspaceId === activeWorkspaceId) return "active";
  if (asleepWorkspaceIds?.has(workspaceId)) return "inactive";
  return "idle";
}

function isLightDocument(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("light")
  );
}

export function WorkspaceStatusDot({
  state,
}: {
  state: WorkspaceActivityState;
}) {
  if (state === "active") {
    return (
      <span
        aria-hidden="true"
        data-ws-status="active"
        title="Active"
        className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
        style={{
          background: "var(--color-ws-active)",
          boxShadow: "0 0 0 2px var(--color-ws-active-glow)",
        }}
      />
    );
  }
  if (state === "inactive") {
    return (
      <span
        role="img"
        aria-label="asleep"
        data-ws-status="inactive"
        title="Inactive (asleep)"
        className="inline-flex shrink-0 items-center justify-center text-[10px] leading-none"
        style={{ color: "var(--color-ws-inactive)" }}
      >
        ○
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-ws-status="idle"
      title="Idle (awake)"
      className="inline-block h-[6.5px] w-[6.5px] shrink-0 rounded-full"
      style={{
        background: "var(--color-ws-idle)",
      }}
    />
  );
}

export function WorkspaceIconBadge({
  icon,
  color,
  state,
  size = "sm",
}: {
  icon?: string | null;
  color?: string | null;
  state: WorkspaceActivityState;
  size?: "sm" | "md";
}) {
  const IconComp = getWorkspaceIconComponent(icon);
  const swatch = getWorkspaceColorSwatch(color);
  const light = isLightDocument();
  const swatchFg = swatch ? (light ? swatch.lightFg : swatch.darkFg) : null;

  const boxClass =
    size === "md"
      ? "flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px] transition-all"
      : "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] transition-all";
  const iconSize = size === "md" ? 15 : 13;

  let fg: string;
  let bg: string;
  let border: string;
  let opacity = 1;
  let filter: string | undefined;

  if (state === "active") {
    fg = swatchFg ?? "var(--color-accent)";
    bg = swatch ? swatch.softBg : "rgba(59, 130, 246, 0.14)";
    border = swatch ? `1px solid ${swatch.borderTint}` : "1px solid rgba(59, 130, 246, 0.30)";
  } else if (state === "idle") {
    fg = swatchFg ?? "var(--color-ws-idle)";
    bg = swatch ? swatch.softBg : "var(--color-ws-idle-soft)";
    border = "1px solid transparent";
    opacity = swatch ? 0.86 : 0.9;
  } else {
    fg = swatchFg ?? "var(--color-ws-inactive)";
    bg = "transparent";
    border = "1px solid var(--color-border-subtle)";
    opacity = 0.56;
    filter = "saturate(0.45)";
  }

  return (
    <span
      data-ws-state={state}
      className={boxClass}
      style={{
        color: fg,
        background: bg,
        border,
        opacity,
        filter,
      }}
    >
      <IconComp size={iconSize} aria-hidden="true" strokeWidth={1.9} />
    </span>
  );
}

export type WorkspaceSortMode = "name-asc" | "name-desc" | "status";

const STATE_RANK: Record<WorkspaceActivityState, number> = {
  active: 0,
  idle: 1,
  inactive: 2,
};

export function sortWorkspaceIds(
  workspaces: ReadonlyArray<DesktopWorkspace>,
  mode: WorkspaceSortMode,
  activeWorkspaceId: string | null,
  asleepWorkspaceIds?: ReadonlySet<string>
): string[] {
  const copy = [...workspaces];
  if (mode === "name-asc") {
    copy.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  } else if (mode === "name-desc") {
    copy.sort((a, b) => b.name.localeCompare(a.name, undefined, { sensitivity: "base" }));
  } else {
    copy.sort((a, b) => {
      const ra = STATE_RANK[resolveWorkspaceActivityState(a.id, activeWorkspaceId, asleepWorkspaceIds)];
      const rb = STATE_RANK[resolveWorkspaceActivityState(b.id, activeWorkspaceId, asleepWorkspaceIds)];
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }
  return copy.map((w) => w.id);
}

export function moveWorkspaceId(
  orderedIds: ReadonlyArray<string>,
  sourceId: string,
  targetId: string,
  position: "before" | "after"
): string[] {
  if (sourceId === targetId) return [...orderedIds];
  const fromIdx = orderedIds.indexOf(sourceId);
  const toIdx = orderedIds.indexOf(targetId);
  if (fromIdx < 0 || toIdx < 0) return [...orderedIds];
  const next = orderedIds.filter((id) => id !== sourceId);
  const targetIdx = next.indexOf(targetId);
  const insertAt = position === "before" ? targetIdx : targetIdx + 1;
  next.splice(insertAt, 0, sourceId);
  return next;
}
