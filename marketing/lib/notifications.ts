import { sql, newId } from './db';
import { pusherServer } from './pusher';
import { sendMarketingPushToUser } from './host-push';

export type NotificationType =
  | 'REQUEST_ASSIGNED'
  | 'REQUEST_COMPLETED'
  | 'STATUS_CHANGED'
  | 'NEW_COMMENT'
  | 'MENTIONED'
  | 'DUE_APPROACHING'
  | 'OVERDUE'
  | 'APPROVAL_NEEDED';

interface CreateNotificationParams {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  linkUrl?: string;
  sendEmail?: boolean;
}

export async function createNotification({
  userId,
  type,
  title,
  message,
  linkUrl,
  sendEmail = true,
}: CreateNotificationParams) {
  try {
    const rows = await sql`
      INSERT INTO "Notification" (id, "userId", type, title, message, "linkUrl")
      VALUES (${newId()}, ${userId}, ${type}, ${title}, ${message}, ${linkUrl ?? null})
      RETURNING id, "createdAt"`;
    const notification = rows[0];

    // Send real-time notification via Pusher
    try {
      await pusherServer.trigger(`private-user-${userId}`, 'notification', {
        id: notification.id,
        type,
        title,
        message,
        linkUrl,
        createdAt: notification.createdAt,
      });
    } catch (pusherError) {
      console.error('Failed to trigger Pusher notification:', pusherError);
    }

    // OS-level web push, delivered through the PM tool's single push pipe (see
    // host-push.ts for why marketing can't own its own subscription). The host
    // service worker renders { title, body, url } and navigates to url on click;
    // linkUrl is already /marketing-prefixed, so the click lands back in-app.
    await sendMarketingPushToUser(userId, {
      title,
      body: message,
      url: linkUrl ?? '/marketing',
    });

    // Send email notification (Edge compatible via Resend/HTTP)
    if (sendEmail && process.env.RESEND_API_KEY) {
      const urows = await sql`SELECT email, name FROM "User" WHERE id = ${userId}`;
      const user = urows[0];

      if (user?.email) {
        try {
          // Escape interpolated values — name and message are user-authored
          // (message can include chat snippets), so raw interpolation would let
          // them inject markup into the email body.
          const safeName = escapeHtml(user.name || 'there');
          const safeMessage = escapeHtml(message);
          const safeHref = linkUrl ? escapeHtml(`${process.env.NEXT_PUBLIC_APP_URL ?? ''}${linkUrl}`) : '';
          const htmlContent = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <div style="background: linear-gradient(135deg, #6366f1, #8b5cf6); padding: 20px; border-radius: 8px 8px 0 0;">
                <h2 style="color: white; margin: 0;">Employee Request Portal</h2>
              </div>
              <div style="padding: 20px; background: #f8fafc; border-radius: 0 0 8px 8px;">
                <p>Hi ${safeName},</p>
                <p>${safeMessage}</p>
                ${linkUrl ? `<a href="${safeHref}" style="display: inline-block; padding: 10px 20px; background: #6366f1; color: white; text-decoration: none; border-radius: 6px; margin-top: 10px;">View Details</a>` : ''}
              </div>
            </div>
          `;

          await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${process.env.RESEND_API_KEY}`
            },
            body: JSON.stringify({
              from: process.env.EMAIL_FROM || 'EmPortal <noreply@emportal.com>',
              to: user.email,
              subject: title,
              html: htmlContent
            })
          });

          await sql`UPDATE "Notification" SET "emailSent" = true WHERE id = ${notification.id}`;
        } catch (emailError) {
          console.error('Failed to send email notification:', emailError);
        }
      }
    }

    return notification;
  } catch (error) {
    console.error('Failed to create notification:', error);
  }
}

const STATUS_LABELS: Record<string, string> = {
  QUEUE: 'In Queue',
  IN_PROGRESS: 'In Progress',
  AWAITING_APPROVAL: 'Awaiting Approval',
  DONE: 'Done',
  BLOCKED: 'Blocked',
};

// Escape the five HTML-significant characters so user-authored text can't inject
// markup into the notification email body.
function escapeHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Collapse whitespace and clip long bodies so a notification stays glanceable.
function snippet(text: string, max = 140): string {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// "REQ-0001 · Title" when we have the number, otherwise just the quoted title.
function ref(requestTitle: string, requestNumber?: string): string {
  return requestNumber ? `${requestNumber} · ${requestTitle}` : `"${requestTitle}"`;
}

export async function notifyRequestCompleted(
  requestId: string,
  requestTitle: string,
  creatorId: string,
  requestNumber?: string,
  actorName?: string
) {
  await createNotification({
    userId: creatorId,
    type: 'REQUEST_COMPLETED',
    title: `✅ Done — ${ref(requestTitle, requestNumber)}`,
    message: `${actorName || 'Someone'} marked your request "${requestTitle}" as done.`,
    linkUrl: `/marketing/requests/${requestId}`,
  });
}

export async function notifyRequestAssigned(
  requestId: string,
  requestTitle: string,
  assigneeIds: string[],
  requestNumber?: string,
  categoryName?: string
) {
  await Promise.all(
    assigneeIds.map((userId) =>
      createNotification({
        userId,
        type: 'REQUEST_ASSIGNED',
        title: `📌 New ${categoryName || 'request'} assigned — ${requestNumber || requestTitle}`,
        message: `You've been assigned "${requestTitle}"${categoryName ? ` (${categoryName})` : ''}. Open it to see the details.`,
        linkUrl: `/marketing/requests/${requestId}`,
      })
    )
  );
}

export async function notifyStatusChanged(
  requestId: string,
  requestTitle: string,
  newStatus: string,
  notifyUserIds: string[],
  requestNumber?: string,
  actorName?: string,
  fromStatus?: string
) {
  const to = STATUS_LABELS[newStatus] || newStatus;
  const from = fromStatus ? STATUS_LABELS[fromStatus] || fromStatus : null;
  await Promise.all(
    notifyUserIds.map((userId) =>
      createNotification({
        userId,
        type: 'STATUS_CHANGED',
        title: `🔄 ${to} — ${ref(requestTitle, requestNumber)}`,
        message: `${actorName || 'Someone'} moved "${requestTitle}"${from ? ` from ${from}` : ''} to ${to}.`,
        linkUrl: `/marketing/requests/${requestId}`,
      })
    )
  );
}

export async function notifyNewComment(
  requestId: string,
  requestTitle: string,
  senderName: string,
  notifyUserIds: string[],
  content: string,
  requestNumber?: string
) {
  await Promise.all(
    notifyUserIds.map((userId) =>
      createNotification({
        userId,
        type: 'NEW_COMMENT',
        title: `💬 ${senderName} — ${ref(requestTitle, requestNumber)}`,
        message: snippet(content) || `${senderName} sent a message.`,
        linkUrl: `/marketing/requests/${requestId}`,
      })
    )
  );
}

export async function notifyMentioned(
  requestId: string,
  requestTitle: string,
  senderName: string,
  mentionedUserIds: string[],
  content: string,
  requestNumber?: string
) {
  await Promise.all(
    mentionedUserIds.map((userId) =>
      createNotification({
        userId,
        type: 'MENTIONED',
        title: `📣 ${senderName} mentioned you — ${ref(requestTitle, requestNumber)}`,
        message: snippet(content) || `${senderName} mentioned you.`,
        linkUrl: `/marketing/requests/${requestId}`,
      })
    )
  );
}

export async function notifyFileShared(
  requestId: string,
  requestTitle: string,
  senderName: string,
  notifyUserIds: string[],
  fileName: string,
  requestNumber?: string
) {
  await Promise.all(
    notifyUserIds.map((userId) =>
      createNotification({
        userId,
        type: 'NEW_COMMENT',
        title: `📎 ${senderName} shared a file — ${ref(requestTitle, requestNumber)}`,
        message: `${senderName} attached "${fileName}".`,
        linkUrl: `/marketing/requests/${requestId}`,
      })
    )
  );
}
