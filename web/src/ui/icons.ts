// Lucide icons used by the web app (24 px grid, stroke 1.8). Add one here, then use it as <Icon name="…">; only these end up in the bundle.
import { House, ListTree, Ticket, Table, TextAlignStart, GitFork, Zap, Settings2, FlaskConical, PanelLeft, Toolbox, Bot, Camera, Eye, FileCode, Globe, GitPullRequest, PenLine, Plug, WifiOff, ArrowUp, Info, Minimize2, Brain, Trophy, Activity, Cpu, AppWindow, Ellipsis, ArrowRight, ArrowUpRight, ArrowDownRight, ChartPie, Check, ChevronDown, Clock, Layers, Terminal, Pen, MessageCircle, ChartLine, Circle, CircleArrowUp, CircleCheck, CircleStop, CircleX, Copy, ExternalLink, FileText, FolderOpen, Gauge, GitCommitHorizontal, GitBranch, CircleDot, ClipboardList, History, Image, LayoutGrid, LoaderCircle, Lock, Maximize2, Menu, MessagesSquare, Minus, Network, PanelRight, Plus, RotateCcw, Search, Send, Settings, ShieldCheck, SlidersHorizontal, Sparkles, Square, SquareTerminal, Trash2, TriangleAlert, User, UserPlus, Hand, ArrowLeftRight, Users, Webhook, X, RefreshCw, Download, KeyRound, Monitor, Moon, Power, Bell, Folder, ChevronRight, ChevronLeft, ChevronUp, Timer, DollarSign, Target, Wrench, Server, Smartphone, BookOpen, GraduationCap, Percent, Play, Pause, Star, Hash, Link, Scale, Hourglass, CircleAlert, CircleArrowDown, Laptop, SquareCheckBig, Asterisk, ChevronsUpDown, CircleQuestionMark, Library, MessageSquareText, Braces, Box, Flag, Quote, Pin, ScanLine, Mail, Cloud, CreditCard, ShoppingBag, Megaphone, Plane, Film, Palette, Database, Handshake, LifeBuoy, Code, NotebookPen, ListChecks, Workflow, ChartColumn, Compass, PanelsTopLeft, Container, Bug, Gamepad2, Briefcase } from "lucide-vue-next";

// The Sidekick button's glyph (page 10 "Sidekick nav"): a panel, its left rail and two text lines. Lucide has no such icon.

export const ICONS = {
  house: House, "list-tree": ListTree,
  braces: Braces, box: Box, flag: Flag, quote: Quote, pin: Pin, "scan-line": ScanLine,
  trophy: Trophy, brain: Brain, "arrow-up": ArrowUp, info: Info, minimize: Minimize2,
  "file-text": FileText, "git-commit-horizontal": GitCommitHorizontal, "git-branch": GitBranch, "circle-dot": CircleDot, "clipboard-list": ClipboardList, user: User, activity: Activity, cpu: Cpu, "arrow-right": ArrowRight, "arrow-up-right": ArrowUpRight, "arrow-down-right": ArrowDownRight, "chart-pie": ChartPie, check: Check, circle: Circle, "circle-arrow-up": CircleArrowUp, "circle-x": CircleX, "rotate-ccw": RotateCcw, "chevron-down": ChevronDown, "chart-line": ChartLine, "circle-check": CircleCheck, "circle-stop": CircleStop, copy: Copy,
  "external-link": ExternalLink, gauge: Gauge, history: History, image: Image, "layout-grid": LayoutGrid, loader: LoaderCircle, lock: Lock, maximize: Maximize2,
  menu: Menu, message: MessagesSquare, minus: Minus, network: Network, plus: Plus, search: Search, send: Send, settings: Settings, "shield-check": ShieldCheck,
  "folder-open": FolderOpen, sliders: SlidersHorizontal, sparkles: Sparkles, square: Square, "square-terminal": SquareTerminal, trash: Trash2, "triangle-alert": TriangleAlert, users: Users, "user-plus": UserPlus, hand: Hand, "arrow-left-right": ArrowLeftRight, "panel-right": PanelRight, "panel-left": PanelLeft, zap: Zap, "settings-2": Settings2, flask: FlaskConical,
  clock: Clock, layers: Layers, terminal: Terminal, pen: Pen, "message-circle": MessageCircle,
  bot: Bot, camera: Camera, eye: Eye, "file-code": FileCode, globe: Globe, "git-pull-request": GitPullRequest, "pen-line": PenLine, plug: Plug, "wifi-off": WifiOff,
  "refresh-cw": RefreshCw, download: Download, "key-round": KeyRound, monitor: Monitor, moon: Moon, power: Power, bell: Bell, folder: Folder,
  "chevron-right": ChevronRight, "chevron-left": ChevronLeft, "chevron-up": ChevronUp, timer: Timer, dollar: DollarSign, target: Target, wrench: Wrench, server: Server,
  smartphone: Smartphone, "book-open": BookOpen, "graduation-cap": GraduationCap, percent: Percent, play: Play, pause: Pause, star: Star, hash: Hash, link: Link, scale: Scale, hourglass: Hourglass, "circle-alert": CircleAlert, "circle-arrow-down": CircleArrowDown, laptop: Laptop, "square-check": SquareCheckBig, "chevrons-up-down": ChevronsUpDown, asterisk: Asterisk, "circle-question": CircleQuestionMark, library: Library, "message-square-text": MessageSquareText,
  // the work kinds of src/net/works/kinds.ts name these
  ticket: Ticket, table: Table, text: TextAlignStart, review: GitPullRequest,
  "git-fork": GitFork, toolbox: Toolbox, webhook: Webhook, x: X, ellipsis: Ellipsis, "app-window": AppWindow,
  // the category icons of the public catalog (its lists name them); an unknown name draws "layout-grid"
  mail: Mail, cloud: Cloud, "credit-card": CreditCard, "shopping-bag": ShoppingBag, megaphone: Megaphone, plane: Plane, film: Film, palette: Palette, database: Database,
  handshake: Handshake, "life-buoy": LifeBuoy, code: Code, "notebook-pen": NotebookPen, "list-checks": ListChecks, workflow: Workflow, "chart-column": ChartColumn,
  compass: Compass, "panels-top-left": PanelsTopLeft, container: Container, bug: Bug, "gamepad-2": Gamepad2, briefcase: Briefcase,
} as const;
export type IconName = keyof typeof ICONS;
