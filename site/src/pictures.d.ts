// Wrangler hands these over as bytes: see "rules" in wrangler.jsonc.
declare module '*.png' {
  const bytes: ArrayBuffer;
  export default bytes;
}
declare module '*.ico' {
  const bytes: ArrayBuffer;
  export default bytes;
}
