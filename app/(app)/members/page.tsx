'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, Person, ROLE_LABELS } from '@/lib/store';
import { MemberDrawer } from '@/components/shared/MemberDrawer';
import { UserPlus, Pencil, Search } from 'lucide-react';

function StatusBadge({ status }: { status: 'pending' | 'active' | 'revoked' }) {
  const styles: Record<string, React.CSSProperties> = {
    pending: { backgroundColor: '#f3f4f6', color: '#374151' },
    active: { backgroundColor: '#f0fdf4', color: '#166534' },
    revoked: { backgroundColor: '#fef2f2', color: '#991b1b' },
  };
  const labels = { pending: 'Pending', active: 'Active', revoked: 'Revoked' };
  return (
    <span className="status-badge" style={styles[status]}>
      {labels[status]}
    </span>
  );
}

export default function MembersPage() {
  const router = useRouter();
  const { people, currentUserRole } = useApp();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Person | null>(null);
  const [query, setQuery] = useState('');
  const [showRevoked, setShowRevoked] = useState(false);

  if (currentUserRole !== 'admin') {
    return (
      <div className="p-8">
        <p style={{ fontSize: 13, color: '#9ca3af' }}>You don&apos;t have permission to manage members.</p>
        <button onClick={() => router.push('/big-events')} className="btn-secondary mt-4">Go to Big Events</button>
      </div>
    );
  }

  // Revoked members are hidden by default so the list stays uncluttered with
  // active staff. The toggle below opts back in to see (and restore) them.
  const revokedCount = people.filter(p => p.memberStatus === 'revoked').length;
  const basePeople = showRevoked ? people : people.filter(p => p.memberStatus !== 'revoked');

  // Name, email and role label are all searchable — role so "admin" narrows to
  // the admins, which is the other way people scan this list.
  const q = query.trim().toLowerCase();
  const visiblePeople = q
    ? basePeople.filter(p =>
        p.name?.toLowerCase().includes(q) ||
        p.email?.toLowerCase().includes(q) ||
        (ROLE_LABELS[p.role] ?? p.role ?? '').toLowerCase().includes(q))
    : basePeople;

  const handleEdit = (person: Person) => {
    setEditingMember(person);
    setIsDrawerOpen(true);
  };

  const handleNew = () => {
    setEditingMember(null);
    setIsDrawerOpen(true);
  };

  const handleCloseDrawer = () => {
    setIsDrawerOpen(false);
    setEditingMember(null);
  };

  return (
    <div className="p-8">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="page-title">Members</h1>
            <p className="page-subtitle">Manage team members and their access roles</p>
          </div>
          <button onClick={handleNew} className="btn-primary flex items-center gap-1.5">
            <UserPlus className="w-3.5 h-3.5" />
            Add Member
          </button>
        </div>

        {people.length > 0 && (
          <div className="relative mb-3">
            <Search
              className="w-3.5 h-3.5 absolute"
              style={{ left: 10, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search members by name, email or role"
              aria-label="Search members"
              style={{
                width: '100%', padding: '7px 10px 7px 30px', fontSize: 13,
                border: '1px solid #e5e7eb', borderRadius: 6, backgroundColor: '#ffffff',
              }}
            />
          </div>
        )}

        {(revokedCount > 0 || showRevoked) && (
          <div className="flex items-center justify-end mb-3">
            <button
              type="button"
              onClick={() => setShowRevoked(v => !v)}
              className="btn-secondary"
              style={{ fontSize: 12, padding: '4px 10px' }}
            >
              {showRevoked
                ? 'Hide revoked members'
                : `Show revoked members${revokedCount > 0 ? ` (${revokedCount})` : ''}`}
            </button>
          </div>
        )}

        {people.length === 0 ? (
          <div className="text-center py-16" style={{ borderTop: '1px solid #f3f4f6' }}>
            <p style={{ fontSize: 13, color: '#9ca3af' }}>No members yet. Add the first member to get started.</p>
          </div>
        ) : visiblePeople.length === 0 ? (
          <div className="text-center py-16" style={{ borderTop: '1px solid #f3f4f6' }}>
            <p style={{ fontSize: 13, color: '#9ca3af' }}>
              {q
                ? <>No members match &ldquo;{query.trim()}&rdquo;.</>
                : 'No active members. Use “Show revoked members” to see revoked ones.'}
            </p>
          </div>
        ) : (
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden', backgroundColor: '#ffffff' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #f3f4f6', backgroundColor: '#f9fafb' }}>
                  <th className="table-header" style={{ padding: '8px 16px', textAlign: 'left' }}>Name</th>
                  <th className="table-header" style={{ padding: '8px 16px', textAlign: 'left' }}>Email</th>
                  <th className="table-header" style={{ padding: '8px 16px', textAlign: 'left' }}>Role</th>
                  <th className="table-header" style={{ padding: '8px 16px', textAlign: 'left' }}>Status</th>
                  <th className="table-header" style={{ padding: '8px 16px', textAlign: 'right' }}></th>
                </tr>
              </thead>
              <tbody>
                {visiblePeople.map((person) => (
                  <tr key={person.id} className="table-row">
                    <td className="table-cell" style={{ padding: '10px 16px', fontWeight: 500 }}>
                      {person.name}
                    </td>
                    <td style={{ padding: '10px 16px', fontSize: 13, color: '#6b7280' }}>
                      {person.email}
                    </td>
                    <td style={{ padding: '10px 16px', fontSize: 13, color: '#374151' }}>
                      {ROLE_LABELS[person.role] ?? person.role}
                    </td>
                    <td style={{ padding: '10px 16px' }}>
                      <StatusBadge status={person.memberStatus} />
                    </td>
                    <td style={{ padding: '10px 16px', textAlign: 'right' }}>
                      <button
                        onClick={() => handleEdit(person)}
                        className="btn-icon"
                        title="Edit member"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-8 p-4 rounded-md" style={{ backgroundColor: '#f9fafb', border: '1px solid #e5e7eb' }}>
          <div style={{ fontSize: 12, fontWeight: 500, color: '#374151', marginBottom: 4 }}>How status works</div>
          <p style={{ fontSize: 12, color: '#6b7280' }}>
            New members start as <strong>Pending</strong> until they sign in with Google for the first time, which sets them to <strong>Active</strong>. To remove access, use <strong>Revoke Access</strong> on the edit drawer — they can no longer sign in and are hidden from this list, but nothing they own is deleted. Revoked members are hidden by default; use <strong>Show revoked members</strong> to see and <strong>restore</strong> them.
          </p>
        </div>
      </div>

      <MemberDrawer isOpen={isDrawerOpen} onClose={handleCloseDrawer} member={editingMember} />
    </div>
  );
}
