declare const APP_VERSION: string;
declare module 'maplibre-worker' {
  const text: string;
  export default text;
}
declare module 'jpeg-worker' {
  const text: string;
  export default text;
}
declare module '*.geojson' {
  const text: string;
  export default text;
}
interface Window {
  petsits?: import('../shared/types.ts').Api;
  PETSITS_SHARE?: import('../shared/types.ts').ShareData;
}
declare const ON_THE_WEB: boolean;
