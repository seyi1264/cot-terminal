/**
 * `?url` asset imports hand back the emitted asset's URL rather than its
 * contents. `vite/client` declares this for extensions Vite knows about, but not
 * for a JSON file requested as an asset, so declare it here.
 */
declare module "*?url" {
  const url: string;
  export default url;
}
