// Every colour in the app comes from here, including the map and the globe.
export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  c: Tokens;
}
export interface Tokens {
  /** Page, raised surfaces, and wells such as empty photo frames. */
  paper: string;
  sheet: string;
  well: string;
  ink: string;
  soft: string;
  line: string;
  edge: string;
  /** Bar across the top. */
  bar: string;
  onBar: string;
  /** Main buttons, and links or headings in the same colour. */
  accent: string;
  accentDeep: string;
  onAccent: string;
  link: string;
  wash: string;
  trip: string;
  focus: string;
  warn: string;
  /** Sharing (green) and removing (red): the button, and the text on it. */
  shared: string;
  onShared: string;
  remove: string;
  onRemove: string;
  /** Background of the bar that appears while removing photos. */
  removeWash: string;
  /** Map. */
  space: string;
  sea: string;
  land: string;
  coast: string;
  state: string;
  grid: string;
  sit: string;
  between: string;
  home: string;
  route: string;
  onPin: string;
  label: string;
  town: string;
  halo: string;
}

export const THEMES: Theme[] = [
  {
    // Ordnance Survey's pink Landranger covers.
    id: 'landranger',
    name: 'Landranger',
    dark: false,
    c: {
      paper: '#fbfaf3',
      sheet: '#ffffff',
      well: '#e6e9df',
      ink: '#22312b',
      soft: '#56645d',
      line: '#d8dcd2',
      edge: '#7f8b82',
      bar: '#c4115f',
      onBar: '#ffffff',
      accent: '#c4115f',
      accentDeep: '#9c0a4a',
      onAccent: '#ffffff',
      link: '#9c0a4a',
      wash: '#fbe9f0',
      trip: '#9a4a0d',
      focus: '#1f6f94',
      warn: '#8a2d0c',
      shared: '#1f7a3d',
      onShared: '#ffffff',
      remove: '#b3261e',
      onRemove: '#ffffff',
      removeWash: '#fbe4e1',
      space: '#dcebf2',
      sea: '#cfe5ef',
      land: '#fbfaf3',
      coast: '#6f9db3',
      state: '#d3ccb4',
      grid: '#b9d6e3',
      sit: '#c4115f',
      between: '#b0560f',
      home: '#5b6b63',
      route: '#22312b',
      onPin: '#ffffff',
      label: '#22312b',
      town: '#5a6961',
      halo: '#fbfaf3',
    },
  },
  {
    // A harbour on a grey morning: slate bar, no strong colour except the pins.
    id: 'harbour',
    name: 'Harbour',
    dark: false,
    c: {
      paper: '#f2f5f7',
      sheet: '#ffffff',
      well: '#dfe6ea',
      ink: '#1d2b36',
      soft: '#506270',
      line: '#d2dbe1',
      edge: '#7c8c98',
      bar: '#2f4f63',
      onBar: '#ffffff',
      accent: '#2b6480',
      accentDeep: '#1f4b61',
      onAccent: '#ffffff',
      link: '#235a75',
      wash: '#e2edf2',
      trip: '#74520f',
      focus: '#b4540a',
      warn: '#8f2f1c',
      shared: '#1f7a3d',
      onShared: '#ffffff',
      remove: '#b3261e',
      onRemove: '#ffffff',
      removeWash: '#f8e5e3',
      space: '#dfe7ec',
      sea: '#c9d8e1',
      land: '#f6f7f4',
      coast: '#7e99a8',
      state: '#ccd3d2',
      grid: '#b8cad5',
      sit: '#24607f',
      between: '#8d6212',
      home: '#5c6a73',
      route: '#1d2b36',
      onPin: '#ffffff',
      label: '#1d2b36',
      town: '#55656f',
      halo: '#f6f7f4',
    },
  },
  {
    // The inside of an old field notebook: buff pages, bottle-green cloth.
    id: 'field-notes',
    name: 'Field notes',
    dark: false,
    c: {
      paper: '#efe6cf',
      sheet: '#f9f3e2',
      well: '#e0d5b8',
      ink: '#33291a',
      soft: '#66583f',
      line: '#d6c9a8',
      edge: '#8c7d5e',
      bar: '#2f5140',
      onBar: '#fbf5e4',
      accent: '#2f5f48',
      accentDeep: '#234836',
      onAccent: '#ffffff',
      link: '#2a5640',
      wash: '#e3e4c9',
      trip: '#86400f',
      focus: '#7a2f64',
      warn: '#8a2d0c',
      shared: '#2b6d33',
      onShared: '#ffffff',
      remove: '#a82a1a',
      onRemove: '#ffffff',
      removeWash: '#f3dcd0',
      space: '#dcd3b9',
      sea: '#c5d2c4',
      land: '#f7efd9',
      coast: '#8a9a83',
      state: '#d8caa3',
      grid: '#b3c3b3',
      sit: '#2f5f48',
      between: '#9a4d14',
      home: '#6b6048',
      route: '#33291a',
      onPin: '#ffffff',
      label: '#33291a',
      town: '#66583f',
      halo: '#f7efd9',
    },
  },
  {
    // The Landranger after dark: moss greys with the same pink turned down.
    id: 'lantern',
    name: 'Lantern',
    dark: true,
    c: {
      paper: '#1b2320',
      sheet: '#25302c',
      well: '#33403a',
      ink: '#ecefe6',
      soft: '#b0bcb3',
      line: '#3a4841',
      edge: '#7d8d84',
      bar: '#121816',
      onBar: '#ecefe6',
      accent: '#f08db4',
      accentDeep: '#f7b3cd',
      onAccent: '#2c0b1a',
      link: '#f5a3c3',
      wash: '#42303a',
      trip: '#eab27c',
      focus: '#8fd0ee',
      warn: '#f3b09a',
      shared: '#6fcf8a',
      onShared: '#0a2413',
      remove: '#d03c32',
      onRemove: '#ffffff',
      removeWash: '#34191b',
      space: '#141b19',
      sea: '#1e2d30',
      land: '#3a4740',
      coast: '#6d8a86',
      state: '#56655c',
      grid: '#2b3d40',
      sit: '#f08db4',
      between: '#e6a567',
      home: '#a6b3aa',
      route: '#ecefe6',
      onPin: '#1b2320',
      label: '#f2f4ec',
      town: '#c3cdc4',
      halo: '#1b2320',
    },
  },
  {
    // A night crossing: deep navy, brass, no green or pink.
    id: 'night-ferry',
    name: 'Night ferry',
    dark: true,
    c: {
      paper: '#141c2e',
      sheet: '#1e2940',
      well: '#2c3852',
      ink: '#e9edf6',
      soft: '#a9b5cc',
      line: '#33405c',
      edge: '#7886a3',
      bar: '#0d1422',
      onBar: '#e9edf6',
      accent: '#e8c06a',
      accentDeep: '#f3d694',
      onAccent: '#2a1f05',
      link: '#edca80',
      wash: '#373a47',
      trip: '#8fc7e0',
      focus: '#a7d8ff',
      warn: '#f5b3a1',
      shared: '#6fcf8a',
      onShared: '#0a2413',
      remove: '#d03c32',
      onRemove: '#ffffff',
      removeWash: '#34191f',
      space: '#0e1524',
      sea: '#17233b',
      land: '#33415c',
      coast: '#6f83a8',
      state: '#4c5b79',
      grid: '#24324f',
      sit: '#e8c06a',
      between: '#84bfda',
      home: '#a1adc4',
      route: '#e9edf6',
      onPin: '#141c2e',
      label: '#f1f4fa',
      town: '#bcc7db',
      halo: '#141c2e',
    },
  },
];
export const MATCH = 'match';
export const themeFor = (id: string, dark: boolean): Theme =>
  THEMES.find((t) => t.id === id) || THEMES.find((t) => t.id === (dark ? 'lantern' : 'landranger'))!;

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
