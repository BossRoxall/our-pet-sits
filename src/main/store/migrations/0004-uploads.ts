// Photos added from outside, looked for in Photos: each file's sum and token, the photos she keeps in this app only,
// and a record of each add to Photos. Never edited once shipped.
export default `
ALTER TABLE photos ADD COLUMN sum TEXT;                            -- SHA-256 of the file as the store holds it, hex; kept after the file goes
ALTER TABLE photos ADD COLUMN token TEXT;                          -- random, never reused: what a ref compares
ALTER TABLE photos ADD COLUMN app_only INTEGER NOT NULL DEFAULT 0; -- she chose "Keep it in this app only"
CREATE INDEX photos_by_sum ON photos(sum);
CREATE TABLE photo_adds(
  sum TEXT PRIMARY KEY,                  -- one add per file, ever
  started INTEGER NOT NULL,              -- ms
  outcome TEXT CHECK (outcome IN ('made', 'unknown')), -- null while it is being sent
  local TEXT, cloud TEXT                 -- what Photos said, once it said
);
`;
