import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users, type DbUser } from './schema.ts';

export async function getOrCreateUser(params: {
  uid: string;
  email?: string | null;
  name?: string | null;
}): Promise<DbUser> {
  const uid = params.uid.trim();
  if (!uid) {
    throw new Error('Cannot resolve database user without uid.');
  }

  try {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existing.length > 0) {
      return existing[0];
    }

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: params.email ?? null,
        name: params.name ?? null,
      })
      .onConflictDoNothing({ target: users.uid })
      .returning();

    if (inserted.length > 0) {
      return inserted[0];
    }

    const fallback = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (fallback.length === 0) {
      throw new Error('User record could not be created or retrieved.');
    }
    return fallback[0];
  } catch (err) {
    console.error('[db/users] getOrCreateUser failed:', err);
    throw err;
  }
}
