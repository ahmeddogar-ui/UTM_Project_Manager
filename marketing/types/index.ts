// DB enum types (formerly imported from @prisma/client; Prisma has been removed).
//
// MEMBER is the baseline every person is auto-provisioned with on first visit to
// /marketing (see marketing/lib/identity.ts). Now that identity is unified with
// the PM tool's Supabase auth, everyone with a PM account can reach /marketing —
// so the default must be the least-privileged role, not DESIGNER (which is a
// coordinator: view_all_requests + assign_request). A Webmaster promotes MEMBER
// to a real job role from the marketing admin UI.
export type Role = 'MEMBER' | 'DESIGNER' | 'MANAGER' | 'ADMIN' | 'CONTENT_CREATOR' | 'SOCIAL_MEDIA_MANAGER' | 'VOLUNTEER_COORDINATOR';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type Status = 'QUEUE' | 'IN_PROGRESS' | 'AWAITING_APPROVAL' | 'DONE' | 'BLOCKED';
export type MessageType = 'TEXT' | 'FILE' | 'SYSTEM';

// A custom field definition attached to a Category ("request type"). The set of
// fields a category defines drives the extra inputs shown on the request form.
export type CustomFieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'checkbox';

export interface CategoryField {
  key: string;          // stable identifier, also the key under Request.customFields
  label: string;        // shown to the user
  type: CustomFieldType;
  options?: string[];   // for 'select'
  required?: boolean;
  placeholder?: string;
}

export interface SessionUser {
  id: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  role: Role;
  isActive: boolean;
}

export interface RequestWithRelations {
  id: string;
  requestNumber: string;
  title: string;
  description: string;
  categoryId: string | null;
  priority: Priority;
  status: Status;
  creatorId: string;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
  category: {
    id: string;
    name: string;
    color: string;
  } | null;
  creator: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
  assignees: {
    id: string;
    userId: string;
    user: {
      id: string;
      name: string | null;
      email: string | null;
      image: string | null;
    };
  }[];
  _count?: {
    chatMessages: number;
    attachments: number;
  };
}

export interface ChatMessageWithSender {
  id: string;
  requestId: string;
  senderId: string;
  content: string;
  type: MessageType;
  fileName: string | null;
  fileOriginal: string | null;
  fileMimeType: string | null;
  fileSize: number | null;
  filePath: string | null;
  createdAt: string;
  sender: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
  mentions: {
    userId: string;
    user: {
      id: string;
      name: string | null;
    };
  }[];
  readReceipts: {
    userId: string;
    readAt: string;
  }[];
}

export interface NotificationData {
  id: string;
  type: string;
  title: string;
  message: string;
  linkUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface StatusBreakdown {
  total: number;
  inQueue: number;
  inProgress: number;
  awaitingApproval: number;
  done: number;
  active: number;
}

export interface DashboardStats {
  totalRequests: number;
  inQueue: number;
  inProgress: number;
  awaitingApproval: number;
  done: number;
  myRequests: number;
  assignedToMe: StatusBreakdown;
  createdByMe: StatusBreakdown;
  upcomingDeadlines: RequestWithRelations[];
  overdueRequests: RequestWithRelations[];
  recentActivity: AuditLogEntry[];
  teamWorkload: WorkloadItem[];
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: any;
  createdAt: string;
  user: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
}

export interface WorkloadItem {
  userId: string;
  name: string;
  image: string | null;
  inQueue: number;
  inProgress: number;
  awaitingApproval: number;
  total: number;
}
