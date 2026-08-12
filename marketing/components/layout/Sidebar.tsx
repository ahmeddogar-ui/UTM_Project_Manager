'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMarketingUser } from '@marketing/components/providers/MarketingUserProvider';
import { useTheme } from '@marketing/components/providers/ThemeProvider';
import { getRoleLabel } from '@marketing/lib/permissions';
import { MARKETING_BASE } from '@marketing/lib/links';
import {
  LayoutDashboard,
  KanbanSquare,
  List,
  Users,
  Tags,
  FileText,
  Settings,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  PlusCircle,
  Hash,
  ArrowLeft,
} from 'lucide-react';

// Chat sections, ordered by how far along the task is (Discord-style).
const CHAT_STATUS_META: { id: string; label: string; emoji: string }[] = [
  { id: 'QUEUE', label: 'In Queue', emoji: '📥' },
  { id: 'IN_PROGRESS', label: 'In Progress', emoji: '🔄' },
  { id: 'AWAITING_APPROVAL', label: 'Awaiting Approval', emoji: '⏳' },
  { id: 'DONE', label: 'Done', emoji: '✅' },
  { id: 'BLOCKED', label: 'Blocked', emoji: '🚫' },
];

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  roles?: string[];
  badge?: number;
}

export default function Sidebar() {
  const pathname = usePathname();
  const user = useMarketingUser();
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [chats, setChats] = useState<any[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const toggleGroup = (status: string) =>
    setCollapsedGroups((prev) => ({ ...prev, [status]: !prev[status] }));

  const role = user?.role || 'DESIGNER';

  // Close the mobile drawer on navigation.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // The hamburger (rendered in the Header) toggles the drawer via this event so
  // open/close stays driven by React state — otherwise the class it sets by hand
  // wouldn't be cleared on navigation.
  useEffect(() => {
    const toggle = () => setMobileOpen((o) => !o);
    window.addEventListener('toggle-sidebar', toggle);
    return () => window.removeEventListener('toggle-sidebar', toggle);
  }, []);

  // Chat list: the requests this user is part of (created or assigned), most
  // recently active first. Refetched on navigation so message counts stay live.
  useEffect(() => {
    if (!user?.id) return;
    fetch('/api/marketing/requests?limit=100')
      .then((r) => r.json())
      .then((data) => {
        const reqs = (data.requests || []) as any[];
        const mine = reqs.filter(
          (r) => r.creatorId === user.id || r.assignees?.some((a: any) => a.userId === user.id)
        );
        mine.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
        setChats(mine.slice(0, 60));
      })
      .catch(() => {});
  }, [user?.id, pathname]);

  const mainNav: NavItem[] = [
    { label: 'Dashboard', href: MARKETING_BASE, icon: <LayoutDashboard size={20} /> },
    { label: 'Requests', href: `${MARKETING_BASE}/requests`, icon: <KanbanSquare size={20} /> },
    { label: 'New Request', href: `${MARKETING_BASE}/requests/new`, icon: <PlusCircle size={20} /> },
  ];

  const adminNav: NavItem[] = [
    { label: 'Users', href: `${MARKETING_BASE}/admin/users`, icon: <Users size={20} />, roles: ['ADMIN'] },
    { label: 'Categories', href: `${MARKETING_BASE}/admin/categories`, icon: <Tags size={20} />, roles: ['ADMIN'] },
    { label: 'Audit Log', href: `${MARKETING_BASE}/admin/audit`, icon: <FileText size={20} />, roles: ['ADMIN'] },
    { label: 'Settings', href: `${MARKETING_BASE}/admin/settings`, icon: <Settings size={20} />, roles: ['ADMIN'] },
  ];

  const filteredAdminNav = adminNav.filter(
    (item) => !item.roles || item.roles.includes(role)
  );

  // The section root (/marketing) must match exactly, or `startsWith` would light
  // up "Dashboard" on every page in the section. Upstream this compared against
  // '/' — under a path prefix that special case matched nothing, so no nav item
  // ever highlighted. It degraded silently rather than erroring.
  const isActive = (href: string) => {
    if (href === MARKETING_BASE) return pathname === MARKETING_BASE;
    return pathname.startsWith(href);
  };

  return (
    <>
      <div
        className={`sidebar-overlay ${mobileOpen ? 'visible' : ''}`}
        onClick={() => setMobileOpen(false)}
      />
      <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
        {/* Exit the full-page takeover. Hard-coded to the PM tool's landing page
            rather than router.back(): history is unpredictable when someone lands
            on /marketing straight from a notification or a bookmark. */}
        <Link href="/big-events" className="marketing-back-link" title="Back to PM Tool">
          <ArrowLeft size={18} />
          <span className="marketing-back-label">Back to PM Tool</span>
        </Link>
        <div className="sidebar-logo">
          <img src="/marketing/logo.png" alt="EmPortal Logo" style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover' }} />
          <span className="sidebar-logo-text">EmPortal</span>
        </div>

        <button
          className="sidebar-toggle"
          onClick={() => setCollapsed(!collapsed)}
          aria-label="Toggle sidebar"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>

        <nav className="sidebar-nav">
          <div className="sidebar-section-label">Main</div>
          {mainNav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`sidebar-link ${isActive(item.href) ? 'active' : ''}`}
            >
              <span className="sidebar-link-icon">{item.icon}</span>
              <span className="sidebar-link-text">{item.label}</span>
              {item.badge ? (
                <span className="sidebar-link-badge">{item.badge}</span>
              ) : null}
            </Link>
          ))}

          {!collapsed && chats.length > 0 && (
            <>
              <div className="sidebar-section-label" style={{ marginTop: '8px' }}>
                Chats
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', maxHeight: '40vh', overflowY: 'auto' }}>
                {CHAT_STATUS_META.map(({ id: status, label, emoji }) => {
                  const group = chats.filter((c) => c.status === status);
                  if (group.length === 0) return null;
                  const isCollapsed = collapsedGroups[status];
                  const unread = group.reduce((n, c) => n + (c.unreadCount || 0), 0);
                  return (
                    <div key={status}>
                      <button
                        type="button"
                        className="sidebar-chat-group-header"
                        onClick={() => toggleGroup(status)}
                      >
                        {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <span style={{ marginLeft: 2 }}>{emoji}</span>
                        <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
                        {unread ? <span className="sidebar-link-badge">{unread}</span> : null}
                      </button>
                      {!isCollapsed &&
                        group.map((c) => (
                          <Link
                            key={c.id}
                            href={`/marketing/requests/${c.id}?tab=chat`}
                            className={`sidebar-link sidebar-chat-link ${pathname === `/requests/${c.id}` ? 'active' : ''}`}
                            title={c.category?.name ? `[${c.category.name}] ${c.title}` : c.title}
                          >
                            {c.category?.name ? (
                              <span className="sidebar-chat-tag" style={{ color: c.category.color }}>
                                {c.category.name}
                              </span>
                            ) : (
                              <span className="sidebar-link-icon"><Hash size={16} /></span>
                            )}
                            <span
                              className="sidebar-link-text"
                              style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                            >
                              {c.title}
                            </span>
                            {c.unreadCount ? (
                              <span className="sidebar-link-badge">{c.unreadCount}</span>
                            ) : null}
                          </Link>
                        ))}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {filteredAdminNav.length > 0 && (
            <>
              <div className="sidebar-section-label" style={{ marginTop: '8px' }}>
                Administration
              </div>
              {filteredAdminNav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`sidebar-link ${isActive(item.href) ? 'active' : ''}`}
                >
                  <span className="sidebar-link-icon">{item.icon}</span>
                  <span className="sidebar-link-text">{item.label}</span>
                </Link>
              ))}
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: collapsed ? 'center' : 'space-between', padding: '0 8px', marginBottom: '12px' }}>
            {!collapsed && (
              <span style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                {theme === 'dark' ? 'Dark mode' : 'Light mode'}
              </span>
            )}
            <button
              className="theme-toggle"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            />
          </div>
          <Link href="/marketing/profile" className="sidebar-user">
            <div className="avatar avatar-md">
              {user?.image ? (
                <img src={user.image} alt={user.name || ''} referrerPolicy="no-referrer" />
              ) : (
                (user?.name || 'U').charAt(0).toUpperCase()
              )}
            </div>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.name || 'User'}</div>
              <div className="sidebar-user-role">
                {getRoleLabel(role as any)}
              </div>
            </div>
          </Link>
        </div>
      </aside>
    </>
  );
}

export function MobileMenuButton() {
  return (
    <button
      className="header-icon-btn mobile-menu-btn"
      onClick={() => window.dispatchEvent(new Event('toggle-sidebar'))}
      aria-label="Menu"
    >
      <List size={20} />
    </button>
  );
}
