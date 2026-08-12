'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { RequestWithRelations } from '@marketing/types';

export default function CalendarView({ requests }: { requests: RequestWithRelations[] }) {
  const router = useRouter();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<'month' | 'week' | 'day'>('month');

  const statusColors: Record<string, string> = {
    QUEUE: 'var(--color-queue)',
    IN_PROGRESS: 'var(--color-progress)',
    AWAITING_APPROVAL: 'var(--color-approval)',
    DONE: 'var(--color-done)',
  };

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const today = new Date();

  const calendarDays = useMemo(() => {
    const days: { date: Date; isCurrentMonth: boolean }[] = [];
    const prevMonthDays = new Date(year, month, 0).getDate();
    for (let i = firstDayOfWeek - 1; i >= 0; i--) {
      days.push({ date: new Date(year, month - 1, prevMonthDays - i), isCurrentMonth: false });
    }
    for (let i = 1; i <= daysInMonth; i++) {
      days.push({ date: new Date(year, month, i), isCurrentMonth: true });
    }
    const remaining = 42 - days.length;
    for (let i = 1; i <= remaining; i++) {
      days.push({ date: new Date(year, month + 1, i), isCurrentMonth: false });
    }
    return days;
  }, [year, month, daysInMonth, firstDayOfWeek]);

  const getRequestsForDate = (date: Date) => {
    return requests.filter((r) => {
      if (!r.dueDate) return false;
      const due = new Date(r.dueDate);
      return due.getFullYear() === date.getFullYear() &&
        due.getMonth() === date.getMonth() &&
        due.getDate() === date.getDate();
    });
  };

  const isToday = (date: Date) => {
    return date.getDate() === today.getDate() &&
      date.getMonth() === today.getMonth() &&
      date.getFullYear() === today.getFullYear();
  };

  const isOverdue = (dueDate: string, status: string) => {
    return new Date(dueDate) < today && status !== 'DONE';
  };

  const navigate = (dir: number) => {
    if (viewMode === 'month') {
      setCurrentDate(new Date(year, month + dir, 1));
    } else if (viewMode === 'week') {
      setCurrentDate(new Date(currentDate.getTime() + dir * 7 * 24 * 60 * 60 * 1000));
    } else {
      setCurrentDate(new Date(currentDate.getTime() + dir * 24 * 60 * 60 * 1000));
    }
  };

  const goToday = () => setCurrentDate(new Date());

  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const getWeekDays = () => {
    const start = new Date(currentDate);
    start.setDate(start.getDate() - start.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      return d;
    });
  };

  return (
    <div className="calendar">
      <div className="calendar-header">
        <div className="calendar-header-title">
          {viewMode === 'day'
            ? currentDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
            : `${monthNames[month]} ${year}`
          }
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--spacing-md)' }}>
          <div className="calendar-view-toggle">
            {(['month', 'week', 'day'] as const).map((v) => (
              <button key={v} className={`calendar-view-btn ${viewMode === v ? 'active' : ''}`} onClick={() => setViewMode(v)}>
                {v.charAt(0).toUpperCase() + v.slice(1)}
              </button>
            ))}
          </div>
          <div className="calendar-header-nav">
            <button className="btn btn-ghost btn-icon btn-sm" onClick={() => navigate(-1)}><ChevronLeft size={18} /></button>
            <button className="btn btn-secondary btn-sm" onClick={goToday}>Today</button>
            <button className="btn btn-ghost btn-icon btn-sm" onClick={() => navigate(1)}><ChevronRight size={18} /></button>
          </div>
        </div>
      </div>

      {viewMode === 'month' && (
        <div className="calendar-grid">
          {dayNames.map((d) => (
            <div key={d} className="calendar-day-header">{d}</div>
          ))}
          {calendarDays.map((day, i) => {
            const dayRequests = getRequestsForDate(day.date);
            return (
              <div key={i} className={`calendar-day ${!day.isCurrentMonth ? 'other-month' : ''} ${isToday(day.date) ? 'today' : ''}`}>
                <div className="calendar-day-number">{day.date.getDate()}</div>
                {dayRequests.slice(0, 3).map((req) => (
                  <div
                    key={req.id}
                    className={`calendar-event ${isOverdue(req.dueDate!, req.status) ? 'overdue' : ''}`}
                    style={{
                      background: statusColors[req.status] || 'var(--color-brand)',
                      color: 'white',
                    }}
                    onClick={(e) => { e.stopPropagation(); router.push(`/marketing/requests/${req.id}`); }}
                    title={req.title}
                  >
                    {req.title}
                  </div>
                ))}
                {dayRequests.length > 3 && (
                  <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)', padding: '0 6px' }}>
                    +{dayRequests.length - 3} more
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'week' && (
        <div style={{ padding: 'var(--spacing-md)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 'var(--spacing-sm)' }}>
            {getWeekDays().map((day, i) => {
              const dayRequests = getRequestsForDate(day);
              return (
                <div key={i} style={{
                  background: 'var(--color-bg-tertiary)',
                  borderRadius: 'var(--radius-lg)',
                  padding: 'var(--spacing-md)',
                  minHeight: '300px',
                  border: isToday(day) ? '2px solid var(--color-brand)' : '1px solid var(--color-border)',
                }}>
                  <div style={{ textAlign: 'center', marginBottom: 'var(--spacing-md)' }}>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-tertiary)' }}>{dayNames[i]}</div>
                    <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 700, color: isToday(day) ? 'var(--color-brand)' : 'var(--color-text-primary)' }}>{day.getDate()}</div>
                  </div>
                  {dayRequests.map((req) => (
                    <div
                      key={req.id}
                      className="calendar-event"
                      style={{ background: statusColors[req.status], color: 'white', marginBottom: '4px' }}
                      onClick={() => router.push(`/marketing/requests/${req.id}`)}
                    >
                      {req.title}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {viewMode === 'day' && (
        <div style={{ padding: 'var(--spacing-xl)' }}>
          {(() => {
            const dayRequests = getRequestsForDate(currentDate);
            return dayRequests.length === 0 ? (
              <div className="empty-state"><p className="empty-state-title">No requests due on this day</p></div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-md)' }}>
                {dayRequests.map((req) => (
                  <div
                    key={req.id}
                    className="card"
                    style={{ cursor: 'pointer', borderLeft: `4px solid ${statusColors[req.status]}` }}
                    onClick={() => router.push(`/marketing/requests/${req.id}`)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <span style={{ color: 'var(--color-text-tertiary)', fontSize: 'var(--font-size-xs)' }}>{req.requestNumber}</span>
                        <h3 style={{ fontSize: 'var(--font-size-md)', fontWeight: 600, marginTop: 2 }}>{req.title}</h3>
                        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)', marginTop: 4 }}>{req.description?.substring(0, 100)}...</p>
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <span className={`badge badge-status-${req.status.toLowerCase()}`}>{req.status.replace('_', ' ')}</span>
                        <span className={`badge badge-priority-${req.priority.toLowerCase()}`}>{req.priority}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
