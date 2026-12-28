'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { useApp, isOrgMemberRole } from '@/lib/store';
import { PushSubscribeButton } from '@/components/shared/PushSubscribeButton';
import { IS_DEMO } from '@/lib/demo';
import {
  ChevronDown,
  Trash2,
  ChevronRight,
  CheckSquare,
  Users,
  UserCheck,
  Calendar,
  CalendarPlus,
  ListTodo,
  LayoutGrid,
  FolderKanban,
  Megaphone,
  BellRing,
} from 'lucide-react';

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { currentUserRole, openEventTabs, removeEventTab } = useApp();
  const [eventsExpanded, setEventsExpanded] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(
    ['/notification-settings', '/calendar', '/recently-deleted'].some(p => pathname?.startsWith(p))
  );

  const isActive = (path: string) => pathname === path;
  const isEventActive = (id: string) => pathname.includes(id);

  const handleTabClose = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    removeEventTab(tabId);
    if (pathname.includes(tabId)) router.push('/big-events');
  };

  const handleTabClick = (tab: { id: string; type: 'big' | 'small' }) => {
    router.push(tab.type === 'big' ? `/big-events/${tab.id}` : `/small-events/${tab.id}`);
  };

  return (
    <aside
      className="fixed left-0 top-0 bottom-0 flex flex-col z-50"
      style={{ width: 220, backgroundColor: '#f7f7f7' }}
    >
      {/* Brand */}
      <div className="px-3 pt-4 pb-2">
        <Link
          href="/big-events"
          className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-[#efefef] transition-colors"
        >
          <Image
            src="/UTM_Students'_Union_logo.png"
            alt="UTMSU"
            height={28}
            width={0}
            style={{ height: 28, width: 'auto' }}
            unoptimized
          />
          <span className="font-semibold" style={{ fontSize: 13, color: '#111827' }}>Events Manager</span>
        </Link>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2 py-1">

        {/* Events section */}
        <div className="mb-1">
          <button
            onClick={() => setEventsExpanded(!eventsExpanded)}
            className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-[#efefef] transition-colors"
            style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af' }}
          >
            <span>Events</span>
            {eventsExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>

          {eventsExpanded && (
            <div className="mt-0.5 space-y-px">
              <Link
                href="/big-events"
                className={`sidebar-link ${isActive('/big-events') || pathname.startsWith('/big-events/') ? 'active' : ''}`}
              >
                <LayoutGrid className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
                <span>Big Events</span>
              </Link>
              <Link
                href="/small-events"
                className={`sidebar-link ${isActive('/small-events') || pathname.startsWith('/small-events/') ? 'active' : ''}`}
              >
                <Calendar className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
                <span>Small Events</span>
              </Link>
              <Link
                href="/projects"
                className={`sidebar-link ${isActive('/projects') || pathname.startsWith('/projects/') ? 'active' : ''}`}
              >
                <FolderKanban className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
                <span>Projects</span>
              </Link>
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="h-px my-2" style={{ backgroundColor: '#e5e7eb' }} />

        {/* My Work section */}
        <div className="mb-0.5 px-2 py-1" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af' }}>
          My Work
        </div>
        <div className="space-y-px">
          <Link
            href="/all-tasks"
            className={`sidebar-link ${isActive('/all-tasks') ? 'active' : ''}`}
          >
            <ListTodo className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
            <span>All Tasks</span>
          </Link>
          <Link
            href="/my-work"
            className={`sidebar-link ${isActive('/my-work') ? 'active' : ''}`}
          >
            <CheckSquare className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
            <span>My Work</span>
          </Link>
        </div>

        {/* Settings — Groups for anyone who may create one, Members for admins
            only. These two used to share one admin-only block, which left
            editors unable to reach groups despite every groups/group_members
            RLS policy granting them. Members stays admin-only because the
            people_* policies really are is_admin() — managing the roster is the
            one thing that separates admin from editor.

            Associates belong here too since 20260811000001: groups_insert is
            is_org_member(). Volunteers do not. */}
        {isOrgMemberRole(currentUserRole) && (
          <>
            <div className="h-px my-2" style={{ backgroundColor: '#e5e7eb' }} />
            <div className="mb-0.5 px-2 py-1" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af' }}>
              Settings
            </div>
            <Link
              href="/groups"
              className={`sidebar-link ${isActive('/groups') ? 'active' : ''}`}
            >
              <Users className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
              <span>Groups</span>
            </Link>
            {currentUserRole === 'admin' && (
              <Link
                href="/members"
                className={`sidebar-link ${isActive('/members') ? 'active' : ''}`}
              >
                <UserCheck className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
                <span>Members</span>
              </Link>
            )}
          </>
        )}

        {/* Personal settings — deliberately OUTSIDE the admin guard above.
            Notifications and the calendar feed are each person's own now, so
            gating them on admin would hide them from everyone who actually
            needs them. (Notifications used to sit inside that block, back when
            the settings behind it were org-wide.) */}
        {/* Collapsible so three low-traffic destinations cost one line at rest.
            Opens automatically when you are already inside one of them, so the
            current page is never hidden behind a collapsed header. */}
        <div className="h-px my-2" style={{ backgroundColor: '#e5e7eb' }} />
        <button
          onClick={() => setSettingsOpen(o => !o)}
          className="mb-0.5 px-2 py-1 w-full flex items-center justify-between"
          style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af' }}
        >
          <span>My Settings</span>
          <ChevronDown
            className="w-3 h-3 transition-transform"
            style={{ transform: settingsOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }}
          />
        </button>
        {settingsOpen && (
          <div className="space-y-px">
            <Link
              href="/notification-settings"
              className={`sidebar-link ${isActive('/notification-settings') ? 'active' : ''}`}
            >
              <BellRing className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
              <span>Notifications</span>
            </Link>
            <Link
              href="/calendar"
              className={`sidebar-link ${isActive('/calendar') ? 'active' : ''}`}
            >
              <CalendarPlus className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
              <span>Add to Calendar</span>
            </Link>
            <Link
              href="/recently-deleted"
              className={`sidebar-link ${isActive('/recently-deleted') ? 'active' : ''}`}
            >
              <Trash2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
              <span>Recently Deleted</span>
            </Link>
          </div>
        )}

        {/* Open event tabs */}
        {openEventTabs.length > 0 && (
          <>
            <div className="h-px my-2" style={{ backgroundColor: '#e5e7eb' }} />
            <div className="mb-0.5 px-2 py-1" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af' }}>
              Open
            </div>
            <div className="space-y-px">
              {openEventTabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => handleTabClick(tab)}
                  className={`sidebar-link w-full text-left justify-between ${isEventActive(tab.id) ? 'active' : ''}`}
                >
                  <span className="truncate">{tab.name || tab.id}</span>
                  <span
                    onClick={(e) => handleTabClose(e, tab.id)}
                    className="btn-icon flex-shrink-0 ml-1"
                  >
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {/* Stays a plain in-app link. /marketing is no longer served by this
            app — middleware forwards it to Raahim's separate deployment — but
            that is invisible from here, which is the point: the URL is the
            contract, not the code behind it. See docs/MARKETING_MOUNT.md. */}
        {!IS_DEMO && (
          <>
            <div className="h-px my-2" style={{ backgroundColor: '#e5e7eb' }} />
            <div className="space-y-px">
              <Link href="/marketing" className="sidebar-link">
                <Megaphone className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#6b7280' }} />
                <span>Marketing Requests</span>
              </Link>
            </div>
          </>
        )}

        <div className="h-px my-2" style={{ backgroundColor: '#e5e7eb' }} />
        <PushSubscribeButton />
      </nav>

    </aside>
  );
}
