'use client';

import { useState, useEffect } from 'react';
import { useApp, UserRole, Person, ROLE_LABELS, ROLE_DESCRIPTIONS } from '@/lib/store';
import { X } from 'lucide-react';

interface MemberDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  member?: Person | null;
}

const inputStyle = {
  width: '100%',
  padding: '7px 10px',
  border: '1px solid #d1d5db',
  borderRadius: 6,
  fontSize: 13,
  color: '#111827',
  backgroundColor: '#ffffff',
  outline: 'none',
} as const;

const readonlyStyle = {
  ...inputStyle,
  backgroundColor: '#f9fafb',
  color: '#6b7280',
  cursor: 'default',
} as const;

const labelStyle = {
  display: 'block',
  fontSize: 11,
  fontWeight: 500,
  color: '#9ca3af',
  marginBottom: 5,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.04em',
};

// Ordered by reach, widest first, so the list reads as a ladder. The
// description under each one is the whole explanation most people will ever
// read about what they are granting — see ROLE_DESCRIPTIONS in the store.
const ROLE_OPTIONS: { value: UserRole; label: string; description: string }[] =
  (['admin', 'editor', 'associate', 'volunteer'] as UserRole[]).map(value => ({
    value,
    label: ROLE_LABELS[value],
    description: ROLE_DESCRIPTIONS[value],
  }));

export function MemberDrawer({ isOpen, onClose, member }: MemberDrawerProps) {
  const { addPerson, updatePerson } = useApp();
  const isEditing = !!member;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  // New members start at the floor. Associate is no longer a safe default:
  // since 20260811000001 it carries org-wide read and write.
  const [role, setRole] = useState<UserRole>('volunteer');
  const [saving, setSaving] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName(member?.name ?? '');
      setEmail(member?.email ?? '');
      setRole(member?.role ?? 'volunteer');
      setEmailError('');
      setConfirmRevoke(false);
      setSaving(false);
    }
  }, [isOpen, member]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.body.style.overflow = '';
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (!name.trim() || !email.trim()) return;
    const trimmedEmail = email.trim();
    const atIdx = trimmedEmail.indexOf('@');
    if (atIdx < 1 || atIdx >= trimmedEmail.length - 1) {
      setEmailError('Please enter a valid email address.');
      return;
    }
    setSaving(true);
    setEmailError('');
    const result = await addPerson({ name: name.trim(), email: email.trim(), role });
    setSaving(false);
    if (result.error === 'email_taken') {
      setEmailError('This email is already in the system.');
      return;
    }
    if (result.error) {
      setEmailError('Something went wrong. Please try again.');
      return;
    }
    onClose();
  };

  const handleUpdate = async () => {
    if (!member) return;
    setSaving(true);
    await updatePerson(member.id, { role });
    setSaving(false);
    onClose();
  };

  const handleRevoke = async () => {
    if (!member) return;
    setSaving(true);
    // Soft revoke: the row stays, its status flips to 'revoked'. Middleware sends
    // a revoked person to /access-denied, so access is gone, but nothing about
    // them — their access grants, group memberships, task ownership, marketing
    // history — is destroyed, so restoring is a one-click reversal (handleRestore
    // below), not a rebuild. A revoked member is hidden from the list by default;
    // the members page has a toggle to show and restore them.
    await updatePerson(member.id, { memberStatus: 'revoked' });
    setSaving(false);
    setConfirmRevoke(false);
    onClose();
  };

  const handleRestore = async () => {
    if (!member) return;
    setSaving(true);
    // Un-revoke. Restored to 'active' rather than 'pending': a previously-linked
    // person stays correctly active, and a never-linked one still gets access
    // (middleware treats active and pending alike) and is finalised on next sign-in.
    await updatePerson(member.id, { memberStatus: 'active' });
    setSaving(false);
    onClose();
  };

  const isRevoked = member?.memberStatus === 'revoked';

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <div className="drawer-content flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>
            {isEditing ? 'Edit Member' : 'Add Member'}
          </span>
          <button onClick={onClose} className="btn-icon">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label style={labelStyle}>Name</label>
            {isEditing ? (
              <div style={readonlyStyle}>{member.name}</div>
            ) : (
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                style={inputStyle}
                autoFocus
              />
            )}
          </div>

          <div>
            <label style={labelStyle}>Email</label>
            {isEditing ? (
              <div style={readonlyStyle}>{member.email}</div>
            ) : (
              <>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setEmailError(''); }}
                  placeholder="email@example.com"
                  style={{ ...inputStyle, borderColor: emailError ? '#ef4444' : '#d1d5db' }}
                />
                {emailError && (
                  <p style={{ fontSize: 12, color: '#ef4444', marginTop: 4 }}>{emailError}</p>
                )}
              </>
            )}
          </div>

          <div>
            <label style={labelStyle}>Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              style={inputStyle}
            >
              {ROLE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            {/* The picked role explained in one line, right where the choice is
                made. Roles are the single most consequential field on this form
                and the labels alone do not carry their meaning. */}
            <p style={{ fontSize: 12, color: '#6b7280', marginTop: 6, lineHeight: 1.45 }}>
              {ROLE_DESCRIPTIONS[role]}
            </p>
          </div>

          {isEditing && !isRevoked && (
            <div style={{ paddingTop: 8, borderTop: '1px solid #f3f4f6' }}>
              <label style={labelStyle}>Access</label>
              {!confirmRevoke ? (
                <button
                  type="button"
                  onClick={() => setConfirmRevoke(true)}
                  className="btn-secondary"
                  style={{ color: '#dc2626', borderColor: '#fecaca' }}
                >
                  Revoke Access
                </button>
              ) : (
                <div
                  className="rounded-md p-3"
                  style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca' }}
                >
                  <p style={{ fontSize: 12, color: '#991b1b', marginBottom: 10 }}>
                    This <strong>revokes {member.name}&apos;s access</strong> — they won&apos;t be able to sign in, and they&apos;re hidden from the members list. Nothing they own is deleted, and you can restore them any time. Continue?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(false)}
                      className="btn-secondary"
                      style={{ fontSize: 12, padding: '4px 10px' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleRevoke}
                      disabled={saving}
                      className="rounded-md font-medium disabled:opacity-40"
                      style={{ fontSize: 12, padding: '4px 10px', backgroundColor: '#ef4444', color: '#ffffff' }}
                    >
                      Yes, Revoke
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {isEditing && isRevoked && (
            <div style={{ paddingTop: 8, borderTop: '1px solid #f3f4f6' }}>
              <label style={labelStyle}>Access</label>
              <div
                className="rounded-md p-3"
                style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0' }}
              >
                <p style={{ fontSize: 12, color: '#166534', marginBottom: 10 }}>
                  {member.name}&apos;s access is <strong>revoked</strong>. Restoring it lets them sign in again and returns them to the members list. Everything they owned is intact.
                </p>
                <button
                  type="button"
                  onClick={handleRestore}
                  disabled={saving}
                  className="rounded-md font-medium disabled:opacity-40"
                  style={{ fontSize: 12, padding: '4px 10px', backgroundColor: '#16a34a', color: '#ffffff' }}
                >
                  {saving ? 'Restoring…' : 'Restore Access'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4" style={{ borderTop: '1px solid #f3f4f6' }}>
          {isEditing ? (
            <button
              onClick={handleUpdate}
              disabled={saving}
              className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          ) : (
            <button
              onClick={handleSave}
              disabled={saving || !name.trim() || !email.trim()}
              className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? 'Adding…' : 'Add Member'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
