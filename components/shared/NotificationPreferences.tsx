'use client';

import { useState } from 'react';
import { CalendarDays, FolderKanban, ListTodo, Check, Loader2, ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export interface PreferenceRow {
  category: 'event' | 'project' | 'task';
  notify_assigned: boolean;
  notify_reminder: boolean;
  reminder_offset_days: number;
  assigned_locked_off: boolean;
  reminder_locked_off: boolean;
}

export interface KillSwitchRow {
  category: 'event' | 'project' | 'task';
  assigned_enabled: boolean;
  reminder_enabled: boolean;
}

type Category = PreferenceRow['category'];

const CATEGORY_META: Record<
  Category,
  { label: string; blurb: string; icon: typeof CalendarDays; reminderLabel: string }
> = {
  event: {
    label: 'Events',
    blurb: 'Big and small events you own or collaborate on',
    icon: CalendarDays,
    reminderLabel: 'Remind me before it starts',
  },
  project: {
    label: 'Projects',
    blurb: 'Projects and subprojects you own or collaborate on',
    icon: FolderKanban,
    reminderLabel: 'Remind me before it is due',
  },
  task: {
    label: 'Tasks',
    blurb: 'Tasks assigned to you, or to a group you are in',
    icon: ListTodo,
    reminderLabel: 'Remind me before it is due',
  },
};

const OFFSET_CHOICES = [1, 2, 3, 5, 7, 14];

// The three rows this page always shows, with the same defaults the database
// uses when a person has no row (see 20260716000006). Rendering falls back to
// these if the server read returns nothing -- an empty preferences page is
// indistinguishable from a broken one, and "no rows" is the NORMAL state for
// anyone who has never changed a setting.
const DEFAULT_ROWS: PreferenceRow[] = (['event', 'project', 'task'] as Category[]).map((category) => ({
  category,
  notify_assigned: true,
  notify_reminder: true,
  reminder_offset_days: 3,
  assigned_locked_off: false,
  reminder_locked_off: false,
}));

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="cal-focus"
      style={{
        width: 36,
        height: 20,
        borderRadius: 999,
        padding: 2,
        flexShrink: 0,
        backgroundColor: disabled ? '#e5e7eb' : checked ? '#111827' : '#d1d5db',
        transition: 'background-color 0.16s ease',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <span
        style={{
          display: 'block',
          width: 16,
          height: 16,
          borderRadius: 999,
          backgroundColor: '#fff',
          transform: `translateX(${checked ? 16 : 0}px)`,
          transition: 'transform 0.16s ease',
          boxShadow: '0 1px 2px rgba(16,24,40,0.2)',
        }}
      />
    </button>
  );
}

export function NotificationPreferences({
  initialPrefs,
  isAdmin,
  initialKillSwitch,
}: {
  initialPrefs: PreferenceRow[];
  isAdmin: boolean;
  initialKillSwitch: KillSwitchRow[];
}) {
  // Never render an empty page. The server read can legitimately come back
  // empty (RPC error, or the function not yet deployed), and a settings page
  // with no settings on it reads as broken rather than as "you're on defaults".
  const [prefs, setPrefs] = useState<PreferenceRow[]>(
    initialPrefs.length > 0 ? initialPrefs : DEFAULT_ROWS
  );
  const [killSwitch, setKillSwitch] = useState<KillSwitchRow[]>(initialKillSwitch);
  const [saving, setSaving] = useState<Category | null>(null);
  const [savedAt, setSavedAt] = useState<Category | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Autosave rather than a Save button: three toggles and a dropdown is not a
  // form, and a Save button on a settings page this small is a step that only
  // exists to be forgotten.
  const save = async (next: PreferenceRow) => {
    setPrefs((p) => p.map((r) => (r.category === next.category ? next : r)));
    setSaving(next.category);
    setError(null);

    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc('set_my_notification_preference', {
      p_category: next.category,
      p_notify_assigned: next.notify_assigned,
      p_notify_reminder: next.notify_reminder,
      p_reminder_offset_days: next.reminder_offset_days,
    });

    setSaving(null);
    if (rpcError) {
      console.error('[NotificationPreferences] save failed:', rpcError);
      setError('Could not save that. Please try again.');
      setPrefs(initialPrefs.length > 0 ? initialPrefs : DEFAULT_ROWS);
      return;
    }
    setSavedAt(next.category);
    setTimeout(() => setSavedAt((c) => (c === next.category ? null : c)), 1800);
  };

  const saveKillSwitch = async (next: KillSwitchRow) => {
    setKillSwitch((k) => k.map((r) => (r.category === next.category ? next : r)));
    const supabase = createClient();
    const { data, error: rpcError } = await supabase.rpc('set_kill_switch', {
      p_category: next.category,
      p_assigned_enabled: next.assigned_enabled,
      p_reminder_enabled: next.reminder_enabled,
    });
    if (rpcError || data === false) {
      console.error('[NotificationPreferences] kill switch failed:', rpcError);
      setError('Could not update the org-wide switch.');
      setKillSwitch(initialKillSwitch);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="cal-callout cal-callout-red">
          <ShieldAlert className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b91c1c' }} />
          <p style={{ fontSize: 12.5, color: '#991b1b', lineHeight: 1.6 }}>{error}</p>
        </div>
      )}

      {prefs.map((row) => {
        const meta = CATEGORY_META[row.category];
        const Icon = meta.icon;

        return (
          <section key={row.category} className="cal-card" style={{ padding: 20 }}>
            <div className="flex items-start justify-between gap-4 mb-5">
              <div className="flex items-start gap-3" style={{ minWidth: 0 }}>
                <div
                  className="flex items-center justify-center flex-shrink-0"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    backgroundColor: '#f9fafb',
                    border: '1px solid #e5e7eb',
                  }}
                >
                  <Icon className="w-4 h-4" style={{ color: '#6b7280' }} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <h2 style={{ fontSize: 14, fontWeight: 600, color: '#111827' }}>{meta.label}</h2>
                  <p style={{ fontSize: 12.5, color: '#6b7280', marginTop: 2, lineHeight: 1.5 }}>
                    {meta.blurb}
                  </p>
                </div>
              </div>

              <div style={{ minWidth: 56, textAlign: 'right' }} aria-live="polite">
                {saving === row.category && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin inline" style={{ color: '#9ca3af' }} />
                )}
                {savedAt === row.category && saving !== row.category && (
                  <span
                    className="inline-flex items-center gap-1"
                    style={{ fontSize: 11.5, color: '#16a34a', fontWeight: 500 }}
                  >
                    <Check className="w-3 h-3" /> Saved
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-3">
              {/* Assigned */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div style={{ fontSize: 13, color: '#374151', fontWeight: 500 }}>
                    When something is assigned to me
                  </div>
                  <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 1 }}>
                    Sent right away, including when it&apos;s created with you on it
                  </div>
                </div>
                <Toggle
                  checked={row.notify_assigned && !row.assigned_locked_off}
                  disabled={row.assigned_locked_off}
                  label={`${meta.label}: notify when assigned`}
                  onChange={(v) => save({ ...row, notify_assigned: v })}
                />
              </div>

              {/* Reminder */}
              <div
                className="flex items-center justify-between gap-4 pt-3"
                style={{ borderTop: '1px solid #f3f4f6' }}
              >
                <div>
                  <div style={{ fontSize: 13, color: '#374151', fontWeight: 500 }}>
                    {meta.reminderLabel}
                  </div>
                  <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 1 }}>
                    One reminder each, never repeated
                  </div>
                </div>

                <div className="flex items-center gap-3 flex-shrink-0">
                  {row.notify_reminder && !row.reminder_locked_off && (
                    <select
                      value={row.reminder_offset_days}
                      onChange={(e) => save({ ...row, reminder_offset_days: Number(e.target.value) })}
                      aria-label={`${meta.label}: days of notice`}
                      className="cal-focus"
                      style={{
                        fontSize: 12.5,
                        padding: '5px 8px',
                        border: '1px solid #e5e7eb',
                        borderRadius: 6,
                        color: '#374151',
                        backgroundColor: '#fff',
                      }}
                    >
                      {OFFSET_CHOICES.map((d) => (
                        <option key={d} value={d}>
                          {d === 1 ? '1 day before' : `${d} days before`}
                        </option>
                      ))}
                    </select>
                  )}
                  <Toggle
                    checked={row.notify_reminder && !row.reminder_locked_off}
                    disabled={row.reminder_locked_off}
                    label={`${meta.label}: remind me`}
                    onChange={(v) => save({ ...row, notify_reminder: v })}
                  />
                </div>
              </div>
            </div>

            {(row.assigned_locked_off || row.reminder_locked_off) && (
              <p
                className="mt-4 px-3 py-2"
                style={{
                  fontSize: 12,
                  color: '#92400e',
                  backgroundColor: '#fffbeb',
                  border: '1px solid #fde68a',
                  borderRadius: 6,
                  lineHeight: 1.5,
                }}
              >
                An admin has turned {row.assigned_locked_off && row.reminder_locked_off
                  ? 'these notifications'
                  : row.assigned_locked_off
                    ? 'assignment notifications'
                    : 'reminders'}{' '}
                off for everyone. Your own setting is kept and will apply again if it&apos;s turned
                back on.
              </p>
            )}
          </section>
        );
      })}

      {isAdmin && killSwitch.length > 0 && (
        <section className="cal-card" style={{ padding: 20 }}>
          <div className="flex items-start gap-3 mb-4">
            <ShieldAlert className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b45309' }} />
            <div>
              <h2 style={{ fontSize: 14, fontWeight: 600, color: '#111827' }}>
                Org-wide switch (admin)
              </h2>
              <p style={{ fontSize: 12.5, color: '#6b7280', marginTop: 2, lineHeight: 1.55 }}>
                Emergency stop if something starts misfiring. Turning a category off silences it for
                everyone immediately. It can only switch things <strong>off</strong> — it never
                overrides someone&apos;s choice to opt out, and it can&apos;t change how much notice
                anyone gets.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {killSwitch.map((k) => (
              <div
                key={k.category}
                className="flex items-center justify-between gap-4 py-2"
                style={{ borderTop: '1px solid #f3f4f6' }}
              >
                <span style={{ fontSize: 13, color: '#374151' }}>{CATEGORY_META[k.category].label}</span>
                <div className="flex items-center gap-5">
                  <label className="flex items-center gap-2" style={{ fontSize: 12, color: '#6b7280' }}>
                    Assignments
                    <Toggle
                      checked={k.assigned_enabled}
                      label={`${k.category}: assignments enabled org-wide`}
                      onChange={(v) => saveKillSwitch({ ...k, assigned_enabled: v })}
                    />
                  </label>
                  <label className="flex items-center gap-2" style={{ fontSize: 12, color: '#6b7280' }}>
                    Reminders
                    <Toggle
                      checked={k.reminder_enabled}
                      label={`${k.category}: reminders enabled org-wide`}
                      onChange={(v) => saveKillSwitch({ ...k, reminder_enabled: v })}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
