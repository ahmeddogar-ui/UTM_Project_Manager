import type { Status } from '@/lib/store';

/** One row in the My Work list. Flattened out of the store's Task so the list
 *  components never have to know about event_id / project_id /
 *  parent_project_item_id and the three-way parent it encodes. */
export interface MyTask {
  id: string;
  title: string;
  status: Status;
  dueDate: string | null;
  notes: string;
  createdAt: string | null;
  /** Where the task lives. 'personal' means no parent: private to this person.
   *  A task inside a subproject reports 'subproject' and its own item id, not
   *  the root project — otherwise two subprojects of one project collapse into
   *  a single section headed by whichever task was found first. */
  parentKind: 'personal' | 'event' | 'project' | 'subproject';
  parentId: string | null;
  parentName: string;
  parentUrl: string | null;
  /** Whether this person may delete this particular row. */
  canDelete: boolean;
}

export const isDone = (t: MyTask) => t.status === 'Done';

/** ISO (YYYY-MM-DD) or DD/MM/YYYY -> local midnight Date, or null.
 *  Date-only parsing throughout: `new Date('2026-08-11')` is UTC midnight and
 *  reads as the 10th anywhere west of Greenwich, which is how due dates end up
 *  looking a day early. */
export function parseDate(str: string | null): Date | null {
  if (!str) return null;
  if (str.includes('/')) {
    const [d, m, y] = str.split('/');
    if (d && m && y) return new Date(Number(y), Number(m) - 1, Number(d));
    return null;
  }
  const [y, m, d] = str.substring(0, 10).split('-');
  if (!y || !m || !d) return null;
  return new Date(Number(y), Number(m) - 1, Number(d));
}

export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Google Tasks' own shorthand: relative for the days you care about, a short
 *  absolute date beyond that, and the year only when it is not this one. */
export function formatDue(str: string | null): { label: string; overdue: boolean } | null {
  const d = parseDate(str);
  if (!d) return null;
  const today = startOfToday();
  const days = Math.round((d.getTime() - today.getTime()) / 86400000);
  if (days === 0) return { label: 'Today', overdue: false };
  if (days === 1) return { label: 'Tomorrow', overdue: false };
  if (days === -1) return { label: 'Yesterday', overdue: true };
  const sameYear = d.getFullYear() === today.getFullYear();
  const label = `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
  return { label, overdue: days < 0 };
}

/** For <input type="date">. */
export function toDateInput(str: string | null): string {
  const d = parseDate(str);
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
