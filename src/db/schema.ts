import {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email'),
  name: text('name'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const savedPlaces = pgTable('saved_places', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  placeId: text('place_id').notNull(),
  title: text('title').notNull(),
  address: text('address').notNull().default(''),
  category: text('category').notNull().default('Saved'),
  note: text('note').notNull().default(''),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const gameScores = pgTable('game_scores', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  playerUid: text('player_uid').notNull(),
  playerName: text('player_name').notNull(),
  score: integer('score').notNull(),
  waveReached: integer('wave_reached').notNull().default(1),
  accuracyPct: integer('accuracy_pct').notNull().default(0),
  durationSec: integer('duration_sec').notNull().default(0),
  victory: boolean('victory').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const studioCreations = pgTable('studio_creations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // 'music' | 'transcript' | 'scene' | 'video'
  title: text('title').notNull(),
  prompt: text('prompt').notNull().default(''),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type DbUser = typeof users.$inferSelect;
export type SavedPlaceRow = typeof savedPlaces.$inferSelect;
export type GameScoreRow = typeof gameScores.$inferSelect;
export type StudioCreationRow = typeof studioCreations.$inferSelect;
