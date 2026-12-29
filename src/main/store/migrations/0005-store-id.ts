// A random id for each store, which every safety copy's note carries, so one store's copies are told from another's.
// Never edited once shipped.
export default `
INSERT OR IGNORE INTO meta(key, value) VALUES('store_id', lower(hex(randomblob(16))));
`;
