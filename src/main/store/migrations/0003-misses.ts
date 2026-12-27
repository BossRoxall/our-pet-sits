// The Photos links that a check found no item for, kept until a photo is marked "Not found in Photos". Never edited
// once shipped.
export default `
CREATE TABLE link_misses(
  photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
  cloud TEXT NOT NULL,                              -- the cloud id that missed; a photo linked to another since has none
  since INTEGER NOT NULL, since_launch TEXT NOT NULL, -- ms, and the launch, of the first check that missed it
  last INTEGER NOT NULL, last_launch TEXT NOT NULL    -- the same for the latest
);
`;
