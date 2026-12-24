import { MATCH, THEMES, type Theme, themeFor } from '../../shared/themes.ts';
import { choice, h } from './dom.ts';
import { dialog } from './overlay.ts';
import { app, setPrefs, themeStyle } from './state.ts';

const sample = (t: Theme) =>
  h(
    'span',
    { class: 'swatch', style: themeStyle(t), 'aria-hidden': 'true' },
    h('i', { class: 's-bar' }),
    h('i', { class: 's-map' }, h('b', {}), h('b', {})),
    h('i', { class: 's-text' }),
    h('i', { class: 's-text short' }),
    h('i', { class: 's-btn' }),
  );

export const MAP_TYPES = [
  ['simple', 'Simple'],
  ['street', 'Street'],
  ['satellite', 'Satellite'],
] as const;
export const MAP_SHAPES = [
  ['globe', 'Globe'],
  ['flat', 'Flat'],
] as const;
export const STORY_VIEWS = [
  ['above', 'Story, then photos'],
  ['side', 'Side by side'],
  ['gallery', 'Photos only'],
  ['reader', 'Easy reader'],
] as const;

/** One setting: its name, what changes it, and a line of help. */
export const setting = (title: string, control: Node | Node[], hint: string) =>
  h('div', { class: 'setting' }, h('h4', {}, title), control, h('p', { class: 'hint' }, hint));

/**
 * A headed group of settings. Only rows that are '' or null are left out: a row that is hidden now may show
 * itself later, so it is kept.
 */
export function group(
  title: string | null,
  rows: (Node | '' | null)[],
  opts: { class?: string; hidden?: boolean } = {},
) {
  return h(
    'section',
    { class: opts.class ? `group ${opts.class}` : 'group', hidden: opts.hidden },
    title && h('h3', {}, title),
    rows.filter((r): r is Node => !!r),
  );
}

export function settingsDialog() {
  const p = app.prefs;
  const themes = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Colours' });
  const options: [string, string, Theme[]][] = [
    [MATCH, app.owner ? 'Match my computer' : 'Match my device', [themeFor(MATCH, false), themeFor(MATCH, true)]],
    ...THEMES.map((t): [string, string, Theme[]] => [t.id, t.name, [t]]),
  ];
  themes.append(
    ...options.map(([id, name, show]) =>
      h(
        'label',
        { class: 'theme' },
        h('input', {
          type: 'radio',
          name: 'theme',
          value: id,
          checked: p.theme === id,
          onchange: () => setPrefs({ theme: id }),
        }),
        h('span', { class: 'pair' }, show.map(sample)),
        h('span', {}, name),
      ),
    ),
  );
  const opens = choice(
    'Open stories as',
    STORY_VIEWS.map((x) => [...x]),
    p.storyView,
    async (storyView) => {
      // The page may have photos marked that a redraw would forget. If they are kept, so is the choice.
      if (app.view.page === 'story' && !(await app.mayLeave())) {
        opens.querySelectorAll('button').forEach((b, n) => {
          b.setAttribute('aria-pressed', String(STORY_VIEWS[n][0] === app.prefs.storyView));
        });
        return;
      }
      setPrefs({ storyView });
      if (app.view.page === 'story') app.render();
    },
  );
  const easy = group('Text and colours', [
    setting(
      'Text size',
      choice(
        'Text size',
        [
          ['normal', 'Normal'],
          ['large', 'Large'],
          ['larger', 'Larger'],
        ],
        p.textSize,
        (textSize) => setPrefs({ textSize }),
      ),
      app.owner
        ? 'Makes the words bigger everywhere in the app. ⌘+ and ⌘− do the same from any page.'
        : 'Makes the words bigger everywhere on these pages.',
    ),
    setting(
      'Spacing',
      choice(
        'Spacing',
        [
          ['comfortable', 'Comfortable'],
          ['compact', 'Compact'],
        ],
        p.spacing,
        (spacing) => setPrefs({ spacing }),
      ),
      'Compact has thinner buttons and less room between things, so more fits on the screen. The words stay the same size.',
    ),
    setting(
      'Colours',
      themes,
      app.owner
        ? 'Match my computer follows the Mac’s light or dark setting.'
        : 'Match my device follows this device’s light or dark setting.',
    ),
  ]);
  const maps = group('Maps and stories', [
    setting(
      'Map',
      [
        choice(
          'Map',
          MAP_TYPES.map((x) => [...x]),
          p.mapType,
          (mapType) => setPrefs({ mapType }),
        ),
        choice(
          'Shape of the map',
          MAP_SHAPES.map((x) => [...x]),
          p.mapShape,
          (mapShape) => setPrefs({ mapShape }),
        ),
      ],
      'Simple works without the internet. Street and Satellite come from OpenFreeMap and EOX, who can see which part of the map is on screen.',
    ),
    setting(
      'Time at each stop',
      choice(
        'Time at each stop',
        [
          [5, '5 seconds'],
          [10, '10 seconds'],
          [30, '30 seconds'],
        ],
        p.journeySeconds,
        (journeySeconds) => setPrefs({ journeySeconds }),
      ),
      'Used when you play the journey, and for slideshows.',
    ),
    setting('Open stories as', opens, 'How a sit’s page is laid out when it opens. Each page can still be switched.'),
  ]);
  const keys = group('Keyboard', [
    setting(
      'Shortcuts of one key',
      choice(
        'Shortcuts of one key',
        [
          ['on', 'On'],
          ['off', 'Off'],
        ],
        p.singleKeys ? 'on' : 'off',
        (v) => setPrefs({ singleKeys: v === 'on' }),
      ),
      'Such as ? for the list of shortcuts. Turn them off if keys get pressed by accident, or if you use voice control.',
    ),
  ]);
  // Photos and iCloud Drive show themselves once the app has looked; the group is drawn hidden until one does.
  let photosGroup: HTMLElement | undefined;
  const owned = app.owner?.settings(() => {
    if (photosGroup) photosGroup.hidden = false;
  });
  const groups = [easy];
  if (owned) {
    photosGroup = group('Photos', [owned.photos], { hidden: true }) as HTMLElement;
    groups.push(group('Your web site', [owned.site]), group('Updates', [owned.updates]), maps, photosGroup, keys);
  } else groups.push(maps, keys);
  dialog(
    'Settings',
    [
      h('div', { class: 'groups' }, groups),
      // Across the bottom, after both columns.
      owned && group(null, [owned.advanced], { class: 'advanced-group' }),
      h(
        'p',
        { class: 'hint' },
        `Our Pet Sits ${APP_VERSION}. Place names from GeoNames (CC BY 4.0), coastlines from Natural Earth.`,
      ),
    ],
    { class: 'wide settings' },
  );
}
