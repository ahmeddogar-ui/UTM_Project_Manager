'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useMarketingUser } from '@marketing/components/providers/MarketingUserProvider';
import { useSocket } from '@marketing/components/providers/SocketProvider';
import { MobileMenuButton } from './Sidebar';
import { Search, Bell, X, CheckCheck } from 'lucide-react';
import { marketingLink } from '@marketing/lib/links';
import type { NotificationData } from '@marketing/types';

export default function Header({ title }: { title?: string }) {
  const router = useRouter();
  const user = useMarketingUser();
  const { socket } = useSocket();
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<any>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [notifications, setNotifications] = useState<NotificationData[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const searchTimeout = useRef<NodeJS.Timeout>();

  // Fetch notifications
  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch('/api/marketing/notifications');
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications);
        setUnreadCount(data.unreadCount);
      }
    } catch (err) {
      console.error('Failed to fetch notifications:', err);
    }
  }, []);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  // Listen for real-time notifications
  useEffect(() => {
    if (!socket || !user?.id) return;
    const channel = socket.subscribe(`private-user-${user.id}`);
    
    const handleNotification = (notification: NotificationData) => {
      setNotifications((prev) => [notification, ...prev]);
      setUnreadCount((prev) => prev + 1);
    };
    
    channel.bind('notification', handleNotification);
    
    return () => {
      channel.unbind('notification', handleNotification);
      socket.unsubscribe(`private-user-${user?.id}`);
    };
  }, [socket, user?.id]);

  // Keep the PWA app-icon badge in sync with the unread count while the app is
  // open (reading notifications clears it; the service worker sets it on push
  // when the app is closed).
  useEffect(() => {
    const nav = navigator as any;
    if (typeof navigator === 'undefined' || !('setAppBadge' in navigator)) return;
    if (unreadCount > 0) nav.setAppBadge(unreadCount).catch(() => {});
    else nav.clearAppBadge?.().catch(() => {});
  }, [unreadCount]);

  // Search
  useEffect(() => {
    if (search.length < 2) {
      setSearchResults(null);
      setShowSearch(false);
      return;
    }

    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/marketing/requests/search?q=${encodeURIComponent(search)}`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data);
          setShowSearch(true);
        }
      } catch (err) {
        console.error('Search failed:', err);
      }
    }, 300);

    return () => {
      if (searchTimeout.current) clearTimeout(searchTimeout.current);
    };
  }, [search]);

  // Click outside handlers
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSearch(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const markAllRead = async () => {
    try {
      await fetch('/api/marketing/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markAllRead: true }),
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      console.error('Failed to mark notifications read:', err);
    }
  };

  const handleNotificationClick = async (notification: NotificationData) => {
    if (!notification.isRead) {
      await fetch('/api/marketing/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationIds: [notification.id] }),
      });
      setNotifications((prev) =>
        prev.map((n) => (n.id === notification.id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }
    if (notification.linkUrl) {
      // Rows written before the port hold a root-absolute '/requests/<id>'.
      // Normalize at read time; the backfill is deferred to cutover.
      router.push(marketingLink(notification.linkUrl));
    }
    setShowNotifications(false);
  };

  const timeAgo = (date: string) => {
    const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
    if (seconds < 60) return 'now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    return `${days}d`;
  };

  return (
    <header className="header">
      <div className="header-left">
        <MobileMenuButton />
        {title && <h1 className="header-title">{title}</h1>}
      </div>

      <div className="header-right">
        <div className="header-search" ref={searchRef}>
          <Search className="header-search-icon" />
          <input
            type="text"
            className="header-search-input"
            placeholder="Search requests, messages..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            id="global-search"
          />
          {showSearch && searchResults && (
            <div className="notification-dropdown search-dropdown">
              <div className="notification-dropdown-header">
                <span className="notification-dropdown-title">Search Results</span>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setShowSearch(false); setSearch(''); }}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="notification-list">
                {searchResults.requests?.length === 0 && searchResults.chatResults?.length === 0 && (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--color-text-tertiary)' }}>
                    No results found
                  </div>
                )}
                {searchResults.requests?.map((req: any) => (
                  <div
                    key={req.id}
                    className="notification-item"
                    onClick={() => {
                      router.push(`/marketing/requests/${req.id}`);
                      setShowSearch(false);
                      setSearch('');
                    }}
                  >
                    <div className="notification-item-content">
                      <div className="notification-item-title">
                        <span style={{ color: 'var(--color-text-tertiary)', marginRight: '6px' }}>{req.requestNumber}</span>
                        {req.title}
                      </div>
                      <div className="notification-item-message">
                        {req.category?.name} • {req.creator?.name}
                      </div>
                    </div>
                  </div>
                ))}
                {searchResults.chatResults?.map((msg: any) => (
                  <div
                    key={msg.id}
                    className="notification-item"
                    onClick={() => {
                      router.push(`/marketing/requests/${msg.request.id}`);
                      setShowSearch(false);
                      setSearch('');
                    }}
                  >
                    <div className="notification-item-content">
                      <div className="notification-item-title">
                        💬 {msg.sender?.name} in {msg.request.requestNumber}
                      </div>
                      <div className="notification-item-message">{msg.content}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div style={{ position: 'relative' }} ref={notifRef}>
          <button
            className="header-icon-btn"
            onClick={() => {
              const opening = !showNotifications;
              setShowNotifications(opening);
              // Opening the tray acknowledges the notifications — clear the count.
              if (opening && unreadCount > 0) markAllRead();
            }}
            aria-label="Notifications"
            id="notification-bell"
          >
            <Bell size={20} />
            {unreadCount > 0 && (
              <span className="badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
            )}
          </button>

          {showNotifications && (
            <div className="notification-dropdown">
              <div className="notification-dropdown-header">
                <span className="notification-dropdown-title">Notifications</span>
                {unreadCount > 0 && (
                  <button className="btn btn-ghost btn-sm" onClick={markAllRead}>
                    <CheckCheck size={14} />
                    Mark all read
                  </button>
                )}
              </div>
              <div className="notification-list">
                {notifications.length === 0 ? (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--color-text-tertiary)' }}>
                    No notifications
                  </div>
                ) : (
                  notifications.slice(0, 20).map((n) => (
                    <div
                      key={n.id}
                      className={`notification-item ${!n.isRead ? 'unread' : ''}`}
                      onClick={() => handleNotificationClick(n)}
                    >
                      <div className="notification-item-content">
                        <div className="notification-item-title">{n.title}</div>
                        <div className="notification-item-message">{n.message}</div>
                      </div>
                      <span className="notification-item-time">{timeAgo(n.createdAt)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
