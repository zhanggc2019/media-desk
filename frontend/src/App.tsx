import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  CalendarDays,
  ChevronRight,
  FileText,
  LayoutDashboard,
  Menu,
  PanelLeft,
  Plus,
  Radio,
  Rss,
  Search,
  Settings,
  UsersRound,
  Workflow,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import { modelCategories } from "./lib/modelCategories";
import { cn } from "./lib/utils";
import { useToday } from "./lib/useToday";
import { Button, Modal } from "./components/ui";
import Plans from "./pages/Planning";
const Reviews = lazy(() => import("./pages/Reviews"));
import Overview from "./pages/Overview";
import { Topics, NewTopic } from "./pages/Topics";
const Drafts = lazy(() => import("./pages/Drafts"));
import { Sources, Accounts, Automations } from "./pages/Operations";
const SettingsPage = lazy(() => import("./pages/Tools").then((m) => ({ default: m.SettingsPage })));

const pages = [
  { to: "/", label: "工作台", icon: LayoutDashboard, page: <Overview /> },
  { to: "/hotspots", label: "热点选题", icon: Radio, page: <Topics /> },
  { to: "/drafts", label: "文章草稿", icon: FileText, page: <Drafts /> },
  { to: "/plans", label: "创作排期", icon: CalendarDays, page: <Plans /> },
  { to: "/reviews", label: "效果复盘", icon: ChartNoAxesCombined, page: <Reviews /> },
  { to: "/sources", label: "信息来源", icon: Rss, page: <Sources /> },
  { to: "/accounts", label: "账号监控", icon: UsersRound, page: <Accounts /> },
  { to: "/automations", label: "自动化", icon: Workflow, page: <Automations /> },
  { to: "/settings", label: "工作区设置", icon: Settings, page: <SettingsPage /> },
];

function DeskMark() {
  return (
    <svg className="desk-mark" viewBox="0 0 36 32" fill="none" aria-hidden="true">
      <path fill="currentColor" d="M1 4 15.8 11.3V31L1 23.6z" />
      <path fill="currentColor" d="M19 11.3 34 4v19.6L19 31z" />
      <path className="desk-fold" d="m6.2 2.3 4.6-2.2 6.6 3.3 6.8-3.3 4.6 2.2-11.4 5.6z" />
    </svg>
  );
}

function Today() {
  const today = useToday();
  return (
    <span className="header-date">
      <CalendarDays size={15} />
      {today.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}
      <span>{today.toLocaleDateString("zh-CN", { weekday: "long" })}</span>
    </span>
  );
}

function Navigation({ close }: { close?: () => void }) {
  const user = useQuery({ queryKey: ["me"], queryFn: api.me });
  const stats = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  const name = user.data?.name || "工作区成员";
  const navItem = ({ to, label, icon: Icon }: (typeof pages)[number]) => {
    const count = to === "/drafts" ? stats.data?.pending_review : 0;
    return (
      <NavLink className="nav-item" key={to} to={to} title={label} aria-label={label} onClick={close}>
        <Icon size={18} />
        <span>{label}</span>
        {count > 0 && <small>{count}</small>}
      </NavLink>
    );
  };
  return (
    <>
      <div className="brand-row">
        <Link to="/" className="brand" aria-label="Media Desk 工作台" onClick={close}>
          <DeskMark />
          <span>Media Desk</span>
        </Link>
        {close && (
          <Dialog.Close className="icon-btn" aria-label="关闭导航">
            <X size={19} />
          </Dialog.Close>
        )}
      </div>
      <nav aria-label="工作区导航">
        {navItem(pages[0])}
        <h2>内容创作</h2>
        {pages.slice(1, 5).map(navItem)}
        <h2>运营管理</h2>
        {pages.slice(5, 8).map(navItem)}
      </nav>
      <div className="sidebar-end">
        {navItem(pages[8])}
        <Link to="/settings" className="user" title={name} onClick={close}>
          <span className="avatar">{name.slice(0, 1)}</span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate">{name}</strong>
            <span className="block truncate text-xs text-muted">{user.data?.email || "未连接"}</span>
          </span>
          <ChevronRight className="text-muted" size={15} />
        </Link>
      </div>
    </>
  );
}

function QuickSearch({ close }: { close: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const topics = useQuery({ queryKey: ["hotspots", undefined], queryFn: () => api.hotspots() });
  const drafts = useQuery({ queryKey: ["drafts"], queryFn: api.drafts });
  const query = text.trim().toLowerCase();
  const items = [
    ...pages.map((p) => ({ ...p, category: "页面" })),
    ...modelCategories.map(({ kind, name, icon }) => ({
      to: "/settings?model=" + kind,
      label: name,
      category: "模型设置",
      icon,
    })),
    ...(topics.data ?? []).map((item) => ({
      to: "/hotspots?topic=" + item.id,
      icon: Radio,
      label: item.title,
      category: "选题",
    })),
    ...(drafts.data ?? []).map((item) => ({
      to: "/drafts?id=" + item.id,
      icon: FileText,
      label: item.title,
      category: "草稿",
    })),
  ].filter((item) => item.label.toLowerCase().includes(query));
  return (
    <Modal title="搜索工作区" onClose={close} initialFocus={input}>
      <label className="search-input w-full">
        <Search size={16} />
        <input
          ref={input}
          type="search"
          aria-label="搜索选题、稿件或页面"
          placeholder="搜索选题、稿件或页面"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="mt-3 max-h-[48dvh] overflow-auto">
        {items.map(({ to, icon: Icon, label, category }) => (
          <Link key={to} className="search-result" to={to} onClick={close}>
            <Icon size={16} />
            <span className="flex-1 truncate">{label}</span>
            <small>{category}</small>
            <ArrowUpRight size={14} />
          </Link>
        ))}
        {!items.length && <p className="py-8 text-center text-muted">没有匹配的内容</p>}
      </div>
    </Modal>
  );
}

export default function App() {
  const { pathname, search } = useLocation();
  const current = pages.find((page) => page.to === pathname) ?? pages[0];
  const [collapsed, toggle] = useState(() => localStorage.getItem("media-desk:rail") === "1");
  const [drawer, setDrawer] = useState(false);
  const [popup, setPopup] = useState<"topic" | "search">();
  const close = () => setPopup(undefined);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    document.title = current.label + " · Media Desk";
    close();
    setDrawer(false);
  }, [current, search]);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("[role=dialog]")
      ) {
        e.preventDefault();
        setPopup("search");
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  return (
    <div className={cn("shell", collapsed && "rail")}>
      <a className="skip-link" href="#workspace">
        跳到主要内容
      </a>
      <aside className="sidebar">
        <Navigation />
      </aside>
      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-shade" />
          <Dialog.Popup className="sidebar mobile-drawer">
            <Dialog.Title className="sr-only">工作区导航</Dialog.Title>
            <Navigation close={() => setDrawer(false)} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-inner">
            <button
              className="icon-btn expand"
              onClick={() => {
                localStorage.setItem("media-desk:rail", collapsed ? "0" : "1");
                toggle(!collapsed);
              }}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            >
              <PanelLeft size={18} />
            </button>
            <button
              className="icon-btn mobile-toggle"
              aria-expanded={drawer}
              aria-label="打开导航"
              onClick={() => setDrawer(true)}
            >
              <Menu size={21} />
            </button>
            <Link className="mobile-brand" aria-label="Media Desk 工作台" to="/">
              <DeskMark />
            </Link>
            <h1>{current.label}</h1>
            {pathname === "/" && <Today />}
            <div className="ml-auto flex items-center gap-2 sm:gap-4">
              <button
                aria-label="搜索工作区"
                onClick={() => setPopup("search")}
                className="quick-search"
              >
                <Search size={16} />
                <span>搜索选题、稿件</span>
                <kbd>Ctrl K</kbd>
              </button>
              {["/", "/hotspots", "/drafts"].includes(pathname) && (
                <Button onClick={() => setPopup("topic")}>
                  <Plus size={16} />
                  新建选题
                </Button>
              )}
            </div>
          </div>
        </header>
        <main id="workspace" tabIndex={-1}>
          <Suspense
            fallback={
              <p className="hint" role="status">
                正在打开工作区…
              </p>
            }
          >
            <Routes>
              {pages.map(({ to, page }) => (
                <Route path={to} key={to} element={page} />
              ))}
              <Route path="/media" element={<Navigate replace to="/drafts" />} />
              <Route path="*" element={<Overview />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      <nav className="mobile-nav" aria-label="常用页面">
        {pages.slice(0, 3).map(({ to, label, icon: Icon }) => (
          <NavLink to={to} key={to}>
            <Icon size={20} />
            {label}
          </NavLink>
        ))}
        <button
          className={pages.slice(3).includes(current) ? "current" : undefined}
          aria-label="更多页面"
          aria-expanded={drawer}
          onClick={() => setDrawer(true)}
        >
          <Menu size={20} />
          更多
        </button>
      </nav>
      {popup === "topic" && <NewTopic onClose={close} />}
      {popup === "search" && <QuickSearch close={close} />}
    </div>
  );
}
