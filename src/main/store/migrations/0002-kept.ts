// The files in the folder that are kept verbatim: lists, papers and anything else that is not a picture. Never edited once shipped.
export default `
CREATE TABLE kept(
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,   -- relative to the folder's root, with '/' between parts
  file TEXT NOT NULL,          -- kept/<id><ext> in the store
  size INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('list', 'paper', 'other'))
);
`;
