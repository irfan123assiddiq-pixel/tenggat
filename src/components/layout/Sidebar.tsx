import { memo } from "react";
import { motion } from "motion/react";
import {
  CalendarDays, CircleCheck, Crosshair, House, ListTodo, PanelLeftClose, PanelLeftOpen,
  Settings, type LucideIcon,
} from "lucide-react";
import { clsx } from "clsx";
import { categories, type Category } from "../../lib/tasks";
import logo from "../../tenggat-banner/logo.png";

const navigation = {
  Ringkasan: House,
  "Fokus Hari Ini": Crosshair,
  "Semua Tugas": ListTodo,
  Kalender: CalendarDays,
  Selesai: CircleCheck,
};

export type Page = keyof typeof navigation | Category | "Pengaturan";

interface SidebarProps {
  page: Page;
  collapsed: boolean;
  reduced: boolean;
  onCollapse: () => void;
  navigate: (page: Page) => void;
}

export const Sidebar = memo(function Sidebar({
  page, collapsed, reduced, onCollapse, navigate,
}: SidebarProps) {
  const label = collapsed ? "Perluas bilah sisi" : "Ciutkan bilah sisi";

  function item(name: Page, Icon?: LucideIcon) {
    const active = name === page;
    return (
      <button key={name} className="nav-item" type="button" onClick={() => navigate(name)}
        aria-label={name} data-tip={collapsed ? name : undefined} aria-current={active ? "page" : undefined}>
        {active && <motion.span className="active-indicator" layoutId={reduced ? undefined : "active-nav"}
          transition={{ duration: 0.2, ease: "easeOut" }} />}
        {Icon ? <Icon /> : <span className="category-dot" data-category={name} />}
        {!collapsed && <span>{name}</span>}
      </button>
    );
  }

  return (
    <aside className={clsx("sidebar", { collapsed })}>
      <button className="brand" onClick={onCollapse} aria-label={label} data-tip={label}
        aria-expanded={!collapsed}>
        <img src={logo} alt="" />
        {!collapsed && "Tenggat"}
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </button>
      <nav aria-label="Navigasi utama">
        {(Object.keys(navigation) as (keyof typeof navigation)[]).map(name => item(name, navigation[name]))}
      </nav>
      <hr />
      <nav className="categories" aria-label="Kategori">
        {!collapsed && <h2 className="eyebrow">Kategori</h2>}
        {categories.map(name => item(name))}
      </nav>
      <footer>
        <hr />
        {item("Pengaturan", Settings)}
        <hr />
        <div className="profile" aria-label="Irfan Assiddiq">
          <span className="avatar">IA</span>
          {!collapsed && "Irfan Assiddiq"}
        </div>
      </footer>
    </aside>
  );
});
