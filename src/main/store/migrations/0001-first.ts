// The first schema. Never edited once shipped: a change goes in a new migration.
export default `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sits(
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- RowKey.i; never reused, so a stale request can't reach a new entry
  key TEXT NOT NULL UNIQUE,            -- OwnedEntry.folder and Entry.id; never changes
  listed INTEGER NOT NULL DEFAULT 1,   -- 0 for a folder that had no list row: row is null, so it is never shared
  type TEXT NOT NULL CHECK (type IN ('Sit','Between','Home')),
  start_day TEXT NOT NULL, end_day TEXT NOT NULL,
  place TEXT NOT NULL, country TEXT NOT NULL DEFAULT '',
  pets_raw TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT '', arrived TEXT NOT NULL DEFAULT '',
  lat REAL, lng REAL, ours INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','skipped')),
  status_on TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',    -- other list columns, as JSON, kept for export
  version INTEGER NOT NULL DEFAULT 1   -- RowKey.raw; goes up on every change to the row's fields or status
);
CREATE TABLE stories(sit_id INTEGER PRIMARY KEY REFERENCES sits(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE TABLE photos(
  id INTEGER PRIMARY KEY,
  sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                  -- MediaItem.name, NFC
  kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
  linked INTEGER NOT NULL DEFAULT 0,   -- has a link record (Photos library.json), with or without a cloud id
  cloud TEXT,                          -- PHCloudIdentifier
  local TEXT, local_for TEXT,          -- this Mac's id, and the cloud id it was found for
  width INTEGER, height INTEGER, lat REAL, lng REAL,
  own TEXT,                            -- files/<id><ext>: the app's own full file of it
  copy TEXT,                           -- files/<id>-shared<ext>: a shared copy that isn't the own file
  small TEXT,                          -- small/<id>.jpg, or small/<id>-<hex>.jpg for one fetched from Photos
  small_for TEXT,                      -- the cloud id that small picture was fetched for; null when made from a file here
  shared INTEGER NOT NULL DEFAULT 0,
  is_out INTEGER NOT NULL DEFAULT 0, is_none INTEGER NOT NULL DEFAULT 0,
  caption TEXT,
  print TEXT,                          -- Photo details.json \`file\`, kept for the move's checks
  UNIQUE(sit_id, name)
);
CREATE INDEX photos_by_cloud ON photos(cloud);
CREATE TABLE photo_tags(photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY(photo_id, pos)) WITHOUT ROWID;
CREATE TABLE pets(id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, breed TEXT,
  same_as TEXT REFERENCES pets(id) DEFERRABLE INITIALLY DEFERRED, not_same_as TEXT NOT NULL DEFAULT '[]');
CREATE TABLE sit_pets(sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, pet_id TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL,
  PRIMARY KEY(sit_id, pos)) WITHOUT ROWID;
CREATE TABLE photo_pets(photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, pet_id TEXT NOT NULL, card INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(photo_id, card, pos)) WITHOUT ROWID;
CREATE TABLE places(name TEXT PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL);  -- places.json
CREATE TABLE odd_rows(pos INTEGER PRIMARY KEY, raw TEXT NOT NULL);                  -- list lines that aren't entries, as typed
CREATE TABLE odd_details(sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  name TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(sit_id, name));            -- Photo details.json records with no photo, kept as JSON
`;
