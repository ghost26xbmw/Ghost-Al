import { and, desc, eq } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.ts';
import {
  gameScores,
  savedPlaces,
  studioCreations,
  type GameScoreRow,
  type SavedPlaceRow,
  type StudioCreationRow,
} from './schema.ts';
import { getOrCreateUser } from './users.ts';

export async function listUserSavedPlaces(uid: string): Promise<SavedPlaceRow[]> {
  if (!isSqlConfigured()) return [];
  try {
    const user = await getOrCreateUser({ uid });
    return await db
      .select()
      .from(savedPlaces)
      .where(eq(savedPlaces.userId, user.id))
      .orderBy(desc(savedPlaces.updatedAt))
      .limit(50);
  } catch (err) {
    console.error('[db/workspaceStore] listUserSavedPlaces failed:', err);
    throw err;
  }
}

export async function upsertUserSavedPlace(params: {
  uid: string;
  email?: string | null;
  name?: string | null;
  placeId: string;
  title: string;
  address: string;
  category: string;
  note: string;
  lat: number;
  lng: number;
}): Promise<SavedPlaceRow> {
  try {
    const user = await getOrCreateUser({
      uid: params.uid,
      email: params.email,
      name: params.name,
    });

    const existing = await db
      .select()
      .from(savedPlaces)
      .where(and(eq(savedPlaces.userId, user.id), eq(savedPlaces.placeId, params.placeId)))
      .limit(1);

    if (existing.length > 0) {
      const [updated] = await db
        .update(savedPlaces)
        .set({
          title: params.title,
          address: params.address,
          category: params.category,
          note: params.note,
          lat: params.lat,
          lng: params.lng,
          updatedAt: new Date(),
        })
        .where(eq(savedPlaces.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(savedPlaces)
      .values({
        userId: user.id,
        placeId: params.placeId,
        title: params.title,
        address: params.address,
        category: params.category,
        note: params.note,
        lat: params.lat,
        lng: params.lng,
      })
      .returning();

    return created;
  } catch (err) {
    console.error('[db/workspaceStore] upsertUserSavedPlace failed:', err);
    throw err;
  }
}

export async function deleteUserSavedPlace(uid: string, placeRowId: number): Promise<boolean> {
  try {
    const user = await getOrCreateUser({ uid });
    const deleted = await db
      .delete(savedPlaces)
      .where(and(eq(savedPlaces.id, placeRowId), eq(savedPlaces.userId, user.id)))
      .returning();
    return deleted.length > 0;
  } catch (err) {
    console.error('[db/workspaceStore] deleteUserSavedPlace failed:', err);
    throw err;
  }
}

export async function listTopGameScores(limit = 15): Promise<GameScoreRow[]> {
  if (!isSqlConfigured()) return [];
  try {
    return await db
      .select()
      .from(gameScores)
      .orderBy(desc(gameScores.score), desc(gameScores.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
  } catch (err) {
    console.error('[db/workspaceStore] listTopGameScores failed:', err);
    throw err;
  }
}

export async function recordUserGameScore(params: {
  uid: string;
  isGuest?: boolean;
  email?: string | null;
  playerName: string;
  score: number;
  waveReached: number;
  accuracyPct: number;
  durationSec: number;
  victory: boolean;
}): Promise<GameScoreRow> {
  try {
    let dbUserId: number | null = null;
    if (!params.isGuest) {
      const user = await getOrCreateUser({
        uid: params.uid,
        email: params.email,
        name: params.playerName,
      });
      dbUserId = user.id;
    }

    const [inserted] = await db
      .insert(gameScores)
      .values({
        userId: dbUserId,
        playerUid: params.uid,
        playerName: params.playerName,
        score: Math.max(0, Math.round(params.score)),
        waveReached: Math.max(1, Math.round(params.waveReached)),
        accuracyPct: Math.min(100, Math.max(0, Math.round(params.accuracyPct))),
        durationSec: Math.max(0, Math.round(params.durationSec)),
        victory: Boolean(params.victory),
      })
      .returning();

    return inserted;
  } catch (err) {
    console.error('[db/workspaceStore] recordUserGameScore failed:', err);
    throw err;
  }
}

export async function listUserStudioCreations(
  uid: string,
  kind?: string
): Promise<StudioCreationRow[]> {
  if (!isSqlConfigured()) return [];
  try {
    const user = await getOrCreateUser({ uid });
    const rows = await db
      .select()
      .from(studioCreations)
      .where(
        kind
          ? and(eq(studioCreations.userId, user.id), eq(studioCreations.kind, kind))
          : eq(studioCreations.userId, user.id)
      )
      .orderBy(desc(studioCreations.createdAt))
      .limit(30);
    return rows;
  } catch (err) {
    console.error('[db/workspaceStore] listUserStudioCreations failed:', err);
    throw err;
  }
}

export async function saveUserStudioCreation(params: {
  uid: string;
  email?: string | null;
  name?: string | null;
  kind: 'music' | 'transcript' | 'scene' | 'video';
  title: string;
  prompt: string;
  metadataJson: string;
}): Promise<StudioCreationRow> {
  try {
    const user = await getOrCreateUser({
      uid: params.uid,
      email: params.email,
      name: params.name,
    });
    const [created] = await db
      .insert(studioCreations)
      .values({
        userId: user.id,
        kind: params.kind,
        title: params.title,
        prompt: params.prompt,
        metadataJson: params.metadataJson,
      })
      .returning();
    return created;
  } catch (err) {
    console.error('[db/workspaceStore] saveUserStudioCreation failed:', err);
    throw err;
  }
}

export async function deleteUserStudioCreation(
  uid: string,
  creationId: number
): Promise<boolean> {
  try {
    const user = await getOrCreateUser({ uid });
    const deleted = await db
      .delete(studioCreations)
      .where(and(eq(studioCreations.id, creationId), eq(studioCreations.userId, user.id)))
      .returning();
    return deleted.length > 0;
  } catch (err) {
    console.error('[db/workspaceStore] deleteUserStudioCreation failed:', err);
    throw err;
  }
}
