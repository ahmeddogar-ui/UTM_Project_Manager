'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '@/lib/store';

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { currentUserRole, openEventTabs, removeEventTab } = useApp();
  const [eventsDropdownOpen, setEventsDropdownOpen] = useState(false);
  const eventsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (eventsRef.current && !eventsRef.current.contains(event.target as Node)) {
        setEventsDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleEventClick = (type: 'big' | 'small') => {
    setEventsDropdownOpen(false);
    router.push(type === 'big' ? '/big-events' : '/small-events');
  };

  const handleTabClose = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    removeEventTab(tabId);
    if (pathname.includes(tabId)) {
      router.push('/small-events');
    }
  };

  const handleTabClick = (tab: { id: string; type: 'big' | 'small' }) => {
    router.push(tab.type === 'big' ? `/big-events/${tab.id}` : `/small-events/${tab.id}`);
  };

  const isActive = (path: string) => pathname === path;
  const isEventActive = (id: string) => pathname.includes(id);

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 h-14 flex items-center justify-between px-6" style={{ backgroundColor: '#1A1A1A' }}>
      <div className="flex items-center gap-6">
        <Link href="/small-events" className="text-white font-semibold text-lg tracking-tight">
          UTMSU Events
        </Link>

        <div className="flex items-center gap-1">
          <div ref={eventsRef} className="relative">
            <button
              onClick={() => setEventsDropdownOpen(!eventsDropdownOpen)}
              className="flex items-center gap-1 px-3 py-2 text-white rounded hover:bg-white/10 transition-colors"
            >
              <span>Events</span>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {eventsDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white rounded-lg shadow-lg py-1 min-w-[160px] border border-gray-200">
                <button
                  onClick={() => handleEventClick('big')}
                  className="w-full text-left px-4 py-2 text-gray-800 hover:bg-gray-50"
                >
                  Big Events
                </button>
                <button
                  onClick={() => handleEventClick('small')}
                  className="w-full text-left px-4 py-2 text-gray-800 hover:bg-gray-50"
                >
                  Small Events
                </button>
              </div>
            )}
          </div>

          <Link
            href="/all-tasks"
            className={`px-3 py-2 text-white rounded hover:bg-white/10 transition-colors ${isActive('/all-tasks') ? 'border-b-2' : ''}`}
            style={isActive('/all-tasks') ? { borderBottomColor: '#FFD400' } : {}}
          >
            All Tasks
          </Link>

          <Link
            href="/my-tasks"
            className={`px-3 py-2 text-white rounded hover:bg-white/10 transition-colors ${isActive('/my-tasks') ? 'border-b-2' : ''}`}
            style={isActive('/my-tasks') ? { borderBottomColor: '#FFD400' } : {}}
          >
            My Tasks
          </Link>

          {openEventTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleTabClick(tab)}
              className={`flex items-center gap-1 px-3 py-2 text-white rounded hover:bg-white/10 transition-colors ${isEventActive(tab.id) ? 'border-b-2' : ''}`}
              style={isEventActive(tab.id) ? { borderBottomColor: '#FFD400' } : {}}
            >
              <span className="max-w-[120px] truncate">{tab.name || tab.id}</span>
              <span
                onClick={(e) => handleTabClose(e, tab.id)}
                className="ml-1 hover:bg-white/20 rounded p-0.5"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </span>
            </button>
          ))}

          {currentUserRole === 'admin' && (
            <Link
              href="/groups"
              className={`px-3 py-2 text-white rounded hover:bg-white/10 transition-colors ${isActive('/groups') ? 'border-b-2' : ''}`}
              style={isActive('/groups') ? { borderBottomColor: '#FFD400' } : {}}
            >
              Groups
            </Link>
          )}
        </div>
      </div>

    </nav>
  );
}
