import {
  index,
  integer,
  primaryKey,
  foreignKey,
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
    sharedBy: text("shared_by"),
    featuredAt: integer("featured_at"),
    tags: text("tags").notNull().default("[]"),
    created: integer("created").notNull(),
  },
  (t) => [index("videos_audience_created").on(t.audience, t.created), index("videos_session").on(t.sessionId, t.created), index("videos_profile").on(t.sharedBy,t.audience,t.featuredAt)],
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
  offerUntil: integer("offer_until"),
  spareId: text("spare_id"),
}, t => [uniqueIndex("session_slot_player").on(t.session,t.slot,t.player),
  index("session_player").on(t.player,t.session),
  index("session_offer_expiry").on(t.offerUntil),
  uniqueIndex("claimed_spare").on(t.spareId)]);

// A listing is single-use. Its public token remains on the winning entry so
// that player can manage the reservation without the private invitation.
export const sparePlaces = sqliteTable("spare_places", {
  token: text("token").primaryKey(),
  session: text("session").notNull().references(() => courtSessions.id),
  slot: integer("slot").notNull(),
}, t => [uniqueIndex("one_open_spare").on(t.session)]);

export const expiredOffers = sqliteTable("expired_offers", {
  entry: integer("entry").primaryKey(),
  player: text("player").notNull(),
  session: text("session").notNull().references(() => courtSessions.id),
  slot: integer("slot").notNull(),
  expired: integer("expired").notNull(),
}, t => [index("recent_expiry").on(t.player,t.expired)]);

// Private invitation lists. Sending snapshots the approved recipients, so
// changing a list never silently shares an existing game with new members.
export const regularGroups = sqliteTable("regular_groups", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  name: text("name").notNull(),
  members: text("members").notNull(),
}, t => [index("regular_group_owner").on(t.owner)]);

export const groupInvites = sqliteTable("group_invites", {
  sender: text("sender").notNull(),
  recipient: text("recipient").notNull(),
  event: text("event").notNull(),
  kind: text("kind").notNull(),
  expires: integer("expires").notNull(),
  dismissed: integer("dismissed").notNull().default(0),
}, t => [
  primaryKey({columns:[t.sender,t.recipient,t.event]}),
  index("active_group_invites").on(t.recipient,t.expires),
]);
export const groupEvents = sqliteTable("group_events", {
  groupId: text("group_id").notNull().references(()=>regularGroups.id,{onDelete:"cascade"}),
  event: text("event").notNull(),
  kind: text("kind").notNull(),
  starts: integer("starts").notNull(),
},t=>[primaryKey({columns:[t.groupId,t.event]})]);

export const playerDiscovery = sqliteTable("player_discovery", {
  player: text("player").primaryKey().references(() => playerProfiles.id),
  revision: text("revision").notNull(),
  area: text("area").notNull(),
  areaKey: text("area_key").notNull(),
  preference: text("preference").notNull(),
  tolerance: integer("tolerance").notNull(),
  windows: text("windows").notNull(),
  audience: text("audience").notNull(),
  alerts: integer("alerts").notNull(),
}, t => [index("player_discovery_area").on(t.areaKey, t.audience)]);

export const hitInvites = sqliteTable("hit_invites", {
  id: text("id").primaryKey(),
  sender: text("sender").notNull().references(() => playerProfiles.id),
  recipient: text("recipient").notNull().references(() => playerProfiles.id),
  senderRevision: text("sender_revision").notNull(),
  recipientRevision: text("recipient_revision").notNull(),
  starts: text("starts").notNull(),
  until: text("until").notNull(),
  status: text("status").notNull(),
  created: integer("created").notNull(),
}, t => [index("hit_sent").on(t.sender, t.created), index("hit_received").on(t.recipient, t.created)]);

export const discoveryMutes = sqliteTable("discovery_mutes", {
  player: text("player").notNull().references(() => playerProfiles.id),
  muted: text("muted").notNull().references(() => playerProfiles.id),
}, t => [primaryKey({ columns: [t.player, t.muted] })]);

// Each opt-in is good for one queue entry, including guest reservations.
export const lineWaitlist = sqliteTable("line_waitlist", {
  entry: integer("entry").primaryKey().references(() => courtEntries.seq, {onDelete: "cascade"}),
  pairHash: text("pair_hash"),
  expires: integer("expires").notNull(),
  recipient: text("recipient"),
  locale: text("locale").notNull(),
  delivery: text("delivery").notNull(),
  attempts: integer("attempts").notNull().default(0),
  nextTry: integer("next_try").notNull().default(0),
  status: text("status").notNull().default("pending"),
}, t => [
  uniqueIndex("line_pair").on(t.pairHash),
  uniqueIndex("line_delivery").on(t.delivery),
  index("line_pending").on(t.status,t.nextTry),
  index("line_recipient").on(t.recipient)
]);

// One private game-finder preset per account, independent of public profiles.
export const finderPlaces = sqliteTable("finder_places", {
  owner: text("owner").primaryKey(),
  places: text("places").notNull(),
  preferences: text("preferences"),
  alertsAfter: integer("alerts_after"),
  readThrough: integer("read_through").notNull().default(0),
});

// The sequence marks a post, independent of the scheduled time or a later cancellation.
export const finderPosts = sqliteTable("finder_posts", {
  seq: integer("seq").primaryKey({autoIncrement:true}),
  ref: text("ref").notNull().unique(),
});
export const finderDevices = sqliteTable("finder_devices", {
  endpoint: text("endpoint").primaryKey(),
  owner: text("owner").notNull().references(()=>finderPlaces.owner,{onDelete:"cascade"}),
  keys: text("keys").notNull(),
  language: text("language").notNull(),
}, t=>[index("finder_device_owner").on(t.owner)]);
export const finderPushKeys = sqliteTable("finder_push_keys", {
  id: integer("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
});

// Membership is explicit and separate from a host's private regular groups.
export const socialTeams = sqliteTable("social_teams", {
  id: text("id").primaryKey(),
  captain: text("captain").notNull().references(() => playerProfiles.id),
  name: text("name").notNull(),
});
export const socialMembers = sqliteTable("social_members", {
  team: text("team").notNull().references(() => socialTeams.id,{onDelete:"cascade"}),
  player: text("player").notNull().references(() => playerProfiles.id),
  accepted: integer("accepted").notNull().default(0),
}, t => [primaryKey({columns:[t.team,t.player]}),index("social_player").on(t.player)]);
export const socialPosts = sqliteTable("social_posts", {
  id: text("id").primaryKey(),
  author: text("author").notNull().references(() => playerProfiles.id),
  audience: text("audience").notNull(),
  team: text("team").references(() => socialTeams.id,{onDelete:"cascade"}),
  content: text("content").notNull(),
  created: integer("created").notNull(),
}, t => [index("social_recent").on(t.created,t.id),index("social_author").on(t.author,t.created)]);
export const socialCheers = sqliteTable("social_cheers", {
  post: text("post").notNull().references(() => socialPosts.id,{onDelete:"cascade"}),
  player: text("player").notNull().references(() => playerProfiles.id),
  kind: text("kind").notNull(),
}, t => [primaryKey({columns:[t.post,t.player]})]);

// Snapshot of the invited roster. Leaving removes access through the team.
// A session itself is still link-only and its reservations are independent.
export const socialGameInvites = sqliteTable("social_game_invites", {
  session: text("session").notNull().references(() => courtSessions.id,{onDelete:"cascade"}),
  team: text("team").notNull(),
  sender: text("sender").notNull(),
  player: text("player").notNull(),
  expires: integer("expires").notNull(),
  dismissed: integer("dismissed").notNull().default(0),
}, t => [
  primaryKey({columns:[t.session,t.player]}),
  foreignKey({columns:[t.team,t.player],foreignColumns:[socialMembers.team,socialMembers.player]}).onDelete("cascade"),
  foreignKey({columns:[t.team,t.sender],foreignColumns:[socialMembers.team,socialMembers.player]}).onDelete("cascade"),
  index("social_upcoming").on(t.player,t.expires),
]);
