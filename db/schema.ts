import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
export const games = sqliteTable(
  "games",
  {
    id: text("id").primaryKey(),
    host: text("host").notNull(),
    requestKey: text("request_key").notNull(),
    event: text("event").notNull(),
    starts: integer("starts").notNull(),
    capacity: integer("capacity").notNull(),
    visibility: text("visibility").notNull().default("unlisted"),
    cancelled: integer("cancelled").notNull().default(0),
  },
  (t) => [
    uniqueIndex("games_host_request").on(t.host, t.requestKey),
    index("games_discovery").on(t.visibility, t.cancelled, t.starts, t.id),
  ],
);
export const bookings = sqliteTable(
  "bookings",
  {
    game: text("game")
      .notNull()
      .references(() => games.id),
    guest: text("guest").notNull(),
    name: text("name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.game, t.guest] }), index("bookings_by_guest").on(t.guest, t.game)],
);

export const videos = sqliteTable(
  "videos",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    title: text("title").notNull(),
    duration: integer("duration").notNull(),
    mime: text("mime").notNull(),
    sessionId: text("session_id"),
    transfer: text("transfer"),
    recovery: text("recovery"),
    bytes: integer("bytes").notNull(),
    audience: text("audience").notNull().default("pending"),
    tags: text("tags").notNull().default("[]"),
    created: integer("created").notNull(),
  },
  (t) => [index("videos_audience_created").on(t.audience, t.created), index("videos_session").on(t.sessionId, t.created)],
);

export const videoComments = sqliteTable(
  "video_comments",
  {
    id: text("id").primaryKey(),
    video: text("video")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    at: integer("at").notNull(),
    author: text("author").notNull(),
    body: text("body").notNull(),
    created: integer("created").notNull(),
  },
  (t) => [index("video_comments_time").on(t.video, t.created)],
);

export const leagues = sqliteTable("leagues", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  document: text("document").notNull(),
  revision: integer("revision").notNull().default(0),
});

export const playerProfiles = sqliteTable("player_profiles", {
  owner: text("owner").primaryKey(),
  id: text("id").notNull().unique(),
  name: text("name").notNull(),
  years: integer("years").notNull(),
  level: text("level").notNull(),
  listed: integer("listed").notNull().default(0),
}, t => [index("player_directory").on(t.listed, t.id)]);

export const friendships = sqliteTable("friendships", {
  low: text("low").notNull().references(() => playerProfiles.id),
  high: text("high").notNull().references(() => playerProfiles.id),
  sender: text("sender").notNull(),
  accepted: integer("accepted").notNull().default(0),
}, t => [primaryKey({ columns: [t.low, t.high] }), index("friendships_high").on(t.high)]);

export const courtSessions = sqliteTable("court_sessions", {
  id: text("id").primaryKey(),
  host: text("host").notNull(),
  requestKey: text("request_key").notNull(),
  details: text("details").notNull(),
  cancelled: integer("cancelled").notNull().default(0),
}, t => [uniqueIndex("session_host_request").on(t.host, t.requestKey)]);

export const courtEntries = sqliteTable("court_entries", {
  seq: integer("seq").primaryKey({autoIncrement:true}),
  session: text("session").notNull().references(() => courtSessions.id),
  slot: integer("slot").notNull(),
  player: text("player").notNull(),
  name: text("name").notNull(),
  confirmed: integer("confirmed").notNull(),
}, t => [uniqueIndex("session_slot_player").on(t.session,t.slot,t.player),
  index("session_player").on(t.player,t.session)]);
