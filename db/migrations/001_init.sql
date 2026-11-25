-- 001_init.sql — TravelBuddy initial schema
-- Spec: API §9, SRS v1.2

BEGIN;

-- ─── Extensions ─────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";      -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "postgis";       -- geography type, ST_DWithin, etc.
CREATE EXTENSION IF NOT EXISTS "ltree";         -- hierarchical categories

-- ─── Helper: uuid v7 (time-ordered) ─────────────────────────────────
-- Uses pgcrypto random bytes; spec says "UUIDv7 preferred"
CREATE OR REPLACE FUNCTION uuid_generate_v7() RETURNS uuid AS $$
DECLARE
  ts_ms bigint;
  uuid_bytes bytea;
BEGIN
  ts_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  -- 6 bytes timestamp (lower 48 bits) + 10 random bytes = 16 bytes
  uuid_bytes := substring(int8send(ts_ms) from 3 for 6) || gen_random_bytes(10);
  -- Set version 7: byte 6 high nibble = 0111
  uuid_bytes := set_byte(uuid_bytes, 6, (get_byte(uuid_bytes, 6) & x'0f'::int) | x'70'::int);
  -- Set variant 2: byte 8 high 2 bits = 10
  uuid_bytes := set_byte(uuid_bytes, 8, (get_byte(uuid_bytes, 8) & x'3f'::int) | x'80'::int);
  RETURN encode(uuid_bytes, 'hex')::uuid;
END;
$$ LANGUAGE plpgsql VOLATILE;

-- ─── users ──────────────────────────────────────────────────────────
-- §9: username TEXT NOT NULL UNIQUE, avatar_upload_id UUID NULL
CREATE TABLE users (
  id              UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  email           TEXT        NOT NULL,
  username        TEXT        NOT NULL,
  display_name    TEXT        NOT NULL,
  password_hash   TEXT,                               -- NULL for Google-only accounts
  avatar_upload_id UUID,                              -- FK added after media_uploads exists
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT users_email_lower   CHECK (email = lower(email)),
  CONSTRAINT users_username_fmt  CHECK (username ~ '^[a-z0-9_]{3,30}$')
);

CREATE UNIQUE INDEX users_email_uniq    ON users (email);
CREATE UNIQUE INDEX users_username_uniq ON users (username);

-- ─── auth_identities (OAuth providers) ──────────────────────────────
CREATE TABLE auth_identities (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider    TEXT        NOT NULL,            -- 'google'
  provider_id TEXT        NOT NULL,            -- sub from ID token
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT auth_identities_provider_uniq UNIQUE (provider, provider_id)
);
CREATE INDEX auth_identities_user_idx ON auth_identities (user_id);

-- ─── refresh_tokens ─────────────────────────────────────────────────
-- Uses revoked_at TIMESTAMPTZ + replaced_by UUID (not boolean revoked)
CREATE TABLE refresh_tokens (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT        NOT NULL UNIQUE,
  family_id   UUID        NOT NULL,            -- for reuse detection
  replaced_by UUID        REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  revoked_at  TIMESTAMPTZ,                     -- NULL = not revoked
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx   ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

-- ─── interest_groups ────────────────────────────────────────────────
CREATE TABLE interest_groups (
  id         UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  slug       TEXT    NOT NULL UNIQUE,
  name       TEXT    NOT NULL,
  sort_order INT     NOT NULL DEFAULT 0
);

-- ─── interests ──────────────────────────────────────────────────────
CREATE TABLE interests (
  id         UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  group_id   UUID    NOT NULL REFERENCES interest_groups(id) ON DELETE CASCADE,
  slug       TEXT    NOT NULL UNIQUE,
  name       TEXT    NOT NULL,
  sort_order INT     NOT NULL DEFAULT 0
);
CREATE INDEX interests_group_idx ON interests (group_id);

-- ─── categories (ltree for hierarchical path) ───────────────────────
-- §9: categories.path ltree with GiST index
CREATE TABLE categories (
  id    UUID  PRIMARY KEY DEFAULT uuid_generate_v7(),
  slug  TEXT  NOT NULL UNIQUE,
  name  TEXT  NOT NULL,
  path  ltree NOT NULL
);
CREATE INDEX categories_path_gist ON categories USING GIST (path);

-- ─── scoring_config ─────────────────────────────────────────────────
CREATE TABLE scoring_config (
  id          UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  key         TEXT    NOT NULL UNIQUE,         -- e.g. 'w_s', 'w_b', 'w_r', 'w_v', 'w_t'
  value       NUMERIC NOT NULL,
  description TEXT
);

-- ─── places ─────────────────────────────────────────────────────────
-- §9: geom geography(Point,4326) with GiST index
-- region_id TEXT NOT NULL DEFAULT 'goa'; tb_review_count (not tb_rating_count);
-- arrival_radius_m nullable (default from config)
CREATE TABLE places (
  id                    UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  name                  TEXT        NOT NULL,
  description           TEXT,
  address               TEXT,
  locality              TEXT,
  region_id             TEXT        NOT NULL DEFAULT 'goa',
  geom                  geography(Point, 4326) NOT NULL,
  opening_hours         JSONB,                     -- OpeningHours JSON
  arrival_radius_m      INT,                       -- nullable; default from config
  is_active             BOOLEAN     NOT NULL DEFAULT true,
  tb_rating_avg         NUMERIC,
  tb_review_count       INT         NOT NULL DEFAULT 0,
  external_rating_avg   NUMERIC,
  external_rating_count INT,
  external_rating_source TEXT,
  external_rating_as_of  DATE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX places_geom_gist  ON places USING GIST (geom);
CREATE INDEX places_active_idx ON places (is_active) WHERE is_active = true;

-- ─── place_categories (many-to-many) ────────────────────────────────
CREATE TABLE place_categories (
  place_id    UUID NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (place_id, category_id)
);

-- ─── place_interests (many-to-many) ─────────────────────────────────
CREATE TABLE place_interests (
  place_id    UUID NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  interest_id UUID NOT NULL REFERENCES interests(id) ON DELETE CASCADE,
  PRIMARY KEY (place_id, interest_id)
);

-- ─── curated_photos (place-level curated images) ────────────────────
CREATE TABLE curated_photos (
  id          UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  place_id    UUID    NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  source      TEXT    NOT NULL DEFAULT 'curated',
  thumb_url   TEXT    NOT NULL,
  medium_url  TEXT    NOT NULL,
  large_url   TEXT    NOT NULL,
  width       INT     NOT NULL,
  height      INT     NOT NULL,
  credit      TEXT,
  sort_order  INT     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX curated_photos_place_idx ON curated_photos (place_id);

-- ─── media_uploads ──────────────────────────────────────────────────
-- §9: purpose CHECK ('review_photo', 'profile_image')
CREATE TABLE media_uploads (
  id                 UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  user_id            UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose            TEXT        NOT NULL CHECK (purpose IN ('review_photo', 'profile_image')),
  status             TEXT        NOT NULL DEFAULT 'pending_upload'
                       CHECK (status IN ('pending_upload', 'processing', 'ready', 'rejected')),
  rejection_reason   TEXT        CHECK (rejection_reason IS NULL OR
                       rejection_reason IN ('unsupported_type', 'too_large', 'corrupt', 'unsafe')),
  content_type       TEXT        NOT NULL,
  size_bytes         INT         NOT NULL,
  s3_raw_key         TEXT        NOT NULL,
  width              INT,
  height             INT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX media_uploads_user_idx ON media_uploads (user_id);

-- ─── media_upload_variants ──────────────────────────────────────────
CREATE TABLE media_upload_variants (
  id          UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  upload_id   UUID    NOT NULL REFERENCES media_uploads(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,                -- 'thumb', 'medium', 'large'
  s3_key      TEXT    NOT NULL,
  width       INT     NOT NULL,
  height      INT     NOT NULL,
  bytes       INT     NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX media_variants_upload_idx ON media_upload_variants (upload_id);

-- Now add the FK from users.avatar_upload_id -> media_uploads (§9)
ALTER TABLE users
  ADD CONSTRAINT users_avatar_fk
  FOREIGN KEY (avatar_upload_id) REFERENCES media_uploads(id) ON DELETE SET NULL;

-- ─── itineraries ────────────────────────────────────────────────────
CREATE TABLE itineraries (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version     INT         NOT NULL DEFAULT 1,
  title       TEXT,
  start_lat   DOUBLE PRECISION NOT NULL,
  start_lng   DOUBLE PRECISION NOT NULL,
  start_label TEXT,
  start_date  DATE        NOT NULL,
  radius_m    DOUBLE PRECISION NOT NULL,
  picks       JSONB       NOT NULL,            -- Pick[]
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX itineraries_user_idx ON itineraries (user_id);

-- ─── itinerary_days ─────────────────────────────────────────────────
CREATE TABLE itinerary_days (
  id           UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  itinerary_id UUID    NOT NULL REFERENCES itineraries(id) ON DELETE CASCADE,
  day_no       INT     NOT NULL,
  date         DATE    NOT NULL,
  UNIQUE (itinerary_id, day_no)
);

-- ─── itinerary_stops ────────────────────────────────────────────────
CREATE TABLE itinerary_stops (
  id              UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  day_id          UUID    NOT NULL REFERENCES itinerary_days(id) ON DELETE CASCADE,
  place_id        UUID    NOT NULL REFERENCES places(id),
  position        INT     NOT NULL,
  planned_minutes INT,
  UNIQUE (day_id, position)
);

-- ─── live_trips ─────────────────────────────────────────────────────
CREATE TABLE live_trips (
  id              UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  itinerary_id    UUID        NOT NULL REFERENCES itineraries(id),
  day_no          INT         NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  current_stop_id UUID,                        -- FK added after live_trip_stops exists
  all_stops_resolved BOOLEAN  NOT NULL DEFAULT false,
  version         INT         NOT NULL DEFAULT 1,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at        TIMESTAMPTZ
);
CREATE INDEX live_trips_user_idx ON live_trips (user_id);
-- §9: Partial unique index — one active trip per user
CREATE UNIQUE INDEX live_trips_active_user_uniq ON live_trips (user_id) WHERE status = 'active';

-- ─── live_trip_stops ────────────────────────────────────────────────
CREATE TABLE live_trip_stops (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  trip_id     UUID        NOT NULL REFERENCES live_trips(id) ON DELETE CASCADE,
  place_id    UUID        NOT NULL REFERENCES places(id),
  position    INT         NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'upcoming'
                CHECK (status IN ('upcoming', 'current', 'visited', 'skipped')),
  visited_at  TIMESTAMPTZ,
  visited_by  TEXT        CHECK (visited_by IS NULL OR visited_by IN ('auto', 'manual')),
  UNIQUE (trip_id, position)
);
CREATE INDEX live_trip_stops_trip_idx ON live_trip_stops (trip_id);

-- FK: live_trips.current_stop_id -> live_trip_stops
ALTER TABLE live_trips
  ADD CONSTRAINT live_trips_current_stop_fk
  FOREIGN KEY (current_stop_id) REFERENCES live_trip_stops(id) ON DELETE SET NULL;

-- ─── reviews ────────────────────────────────────────────────────────
CREATE TABLE reviews (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  place_id    UUID        NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating      INT         NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT reviews_one_per_user_place UNIQUE (user_id, place_id)
);
CREATE INDEX reviews_place_idx ON reviews (place_id);

-- ─── review_photos ──────────────────────────────────────────────────
CREATE TABLE review_photos (
  id          UUID    PRIMARY KEY DEFAULT uuid_generate_v7(),
  review_id   UUID    NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  upload_id   UUID    NOT NULL REFERENCES media_uploads(id),
  sort_order  INT     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX review_photos_review_idx ON review_photos (review_id);

-- ─── reports (content reports, renamed from review_reports) ─────────
CREATE TABLE reports (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v7(),
  review_id   UUID        NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  reporter_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT        NOT NULL CHECK (reason IN ('spam', 'abusive', 'inappropriate_photo', 'other')),
  details     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT reports_one_per_user_review UNIQUE (reporter_id, review_id)
);

COMMIT;
