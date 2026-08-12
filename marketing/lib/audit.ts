import { sql, newId } from './db';

export async function createAuditLog(
  userId: string,
  action: string,
  entityType: string,
  entityId?: string,
  details?: Record<string, any>
) {
  try {
    await sql`
      INSERT INTO "AuditLog" (id, "userId", action, "entityType", "entityId", details)
      VALUES (${newId()}, ${userId}, ${action}, ${entityType}, ${entityId ?? null},
              ${details ? JSON.stringify(details) : null}::jsonb)`;
  } catch (error) {
    console.error('Failed to create audit log:', error);
  }
}
