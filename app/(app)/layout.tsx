import { Sidebar } from '@/components/layout/Sidebar';
import { UndoToast } from '@/components/shared/UndoToast';
import { WriteErrorToast } from '@/components/shared/WriteErrorToast';
import { AppProvider } from '@/lib/store';

// AppProvider moved here from the root layout: every useApp() consumer lives under
// this route group, and mounting it at the root also mounted it on /login,
// /access-denied and /marketing.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <Sidebar />
      <main className="min-h-screen" style={{ marginLeft: 220, backgroundColor: '#ffffff' }}>
        {children}
      </main>
      {/* Mounted once for the whole app: any action can offer an undo without
          each page owning toast state. */}
      <UndoToast />
      {/* The other half of the row-count check in the store: a refused write is
          rolled back, and this is what says so. */}
      <WriteErrorToast />
    </AppProvider>
  );
}
