// Adding an entry and changing one: the same page for both.
import { type Marker as LibreMarker, Marker } from 'maplibre-gl';
import { cleanCaption } from '../../shared/details.ts';
import { VEHICLES } from '../../shared/journey.ts';
import { check } from '../../shared/names.ts';
import { type PetRow, readPets, writePets } from '../../shared/pets.ts';
import { brokenMarks, plainStory, readStory, writeStory } from '../../shared/story.ts';
import type {
  Conflict,
  EntryType,
  Fields,
  MediaItem,
  OwnedEntry,
  Place,
  Point,
  SaveRequest,
  Suggested,
} from '../../shared/types.ts';
import { ZOOM } from '../core/basemaps.ts';
import { combo } from '../core/combo.ts';
import { choice, h, icon, note, problem, reason } from '../core/dom.ts';
import { useKeys } from '../core/keys.ts';
import { makeMap, NO_MAP } from '../core/map.ts';
import { ask } from '../core/overlay.ts';
import { photo } from '../core/photos.ts';
import { app, go } from '../core/state.ts';
import { storyNodes } from '../core/story-view.ts';
import { viewer } from '../core/viewer.ts';
import { dates, plural } from '../core/words.ts';
import { BROKEN_HELP, short } from './broken.ts';
import { send } from './change.ts';
import { duplicatesDialog } from './duplicates.ts';
import { accept, api, own, selectButton, trashWord } from './owner.ts';
import { suggestDialog } from './photos-dialogs.ts';
import { isAway } from './photos-library.ts';
import { storyEditor } from './story-editor.ts';
import { shrinkBlob } from './thumbs.ts';

const PET_TYPES = ['Dog', 'Cat', 'Fish', 'Chicken', 'Rabbit', 'Horse', 'Bird', 'Tortoise', 'Guinea pig'];
const twoPlaces = (n: number) => String(Math.round(n * 100) / 100);

export function formPage(main: HTMLElement, given: unknown): () => void {
  main.className = 'form-page scroller';
  const e = given as OwnedEntry | null;
  // Which version of the files this form is based on.
  let was: SaveRequest['was'] = e && { folder: e.folder, row: e.row, storyHash: e.storyHash };
  let basis: Required<Fields> = {
    type: e?.type || 'Sit',
    start: e?.start || '',
    end: e?.end || '',
    place: e?.place || '',
    country: e?.country || '',
    pets: e?.petsRaw || '',
    arrived: e?.arrived || '',
    lat: e?.at ? twoPlaces(e.at[0]) : '',
    lng: e?.at ? twoPlaces(e.at[1]) : '',
    ours: e?.ours ? 'Yes' : '',
  };
  let basisStory = e?.story || '';
  let type = basis.type as EntryType;
  let saving = false;
  const adding: { file: File; el: HTMLElement; caption: HTMLInputElement }[] = [];
  /** From Photos. Like the files, they wait for Save. */
  const picks: { from: Suggested; caption: HTMLInputElement }[] = [];
  const captions = new Map<MediaItem, HTMLInputElement>();

  // ---------- fields ----------
  const input = (props: Record<string, unknown>) => h('input', { ...props, oninput: () => touched() });
  const start = input({ type: 'date', id: 'start', value: basis.start, max: '2100-01-01' });
  const end = input({ type: 'date', id: 'end', value: basis.end, max: '2100-01-01' });
  const placeBox = combo<Place & { before?: string }>({
    id: 'place',
    value: basis.place,
    free: true,
    find: suggest,
    none: 'Not in the list of towns. That’s fine: keep the name, and put the pin on the map yourself.',
    changed: (_v, o) => {
      if (o?.data) choose(o.data);
      touched();
    },
  });
  const place = placeBox.input;
  const countryBox = combo({
    id: 'country',
    value: basis.country,
    free: true,
    options: [
      ...new Set([
        ...app.entries.map((x) => x.country),
        'England',
        'Scotland',
        'Wales',
        'Northern Ireland',
        'Ireland',
        'USA',
      ]),
    ]
      .filter(Boolean)
      .sort()
      .map((c) => ({ value: c, text: c })),
    changed: () => touched(),
  });
  const country = countryBox.input;
  const story = storyEditor(basisStory, 'The story', () => touched());
  const ours = h('input', { type: 'checkbox', checked: !!basis.ours, onchange: () => touched() });
  const broken = h('div', { class: 'broken-marks', role: 'status' });
  const kinds = choice<EntryType>(
    'Kind of entry',
    [
      ['Sit', 'Pet sit'],
      ['Between', 'Between sits'],
      ['Home', 'At home'],
    ],
    type,
    (t) => {
      type = t;
      drawType();
      touched();
    },
  );
  const countryLabel = h('label', { for: 'country' });
  let arrived = basis.arrived;
  const arrivals = choice(
    'How you got there',
    [['', 'Let the app guess'], ...VEHICLES.map((v): [string, string] => [v, v])],
    VEHICLES.find((v) => v.toLowerCase() === arrived.toLowerCase()) || '',
    (v) => {
      arrived = v;
      touched();
    },
  );

  // When the first day is picked, the last day can't be earlier: start its calendar there.
  start.addEventListener('change', () => {
    end.min = start.value;
    if (!end.value) end.value = start.value;
    drawFind();
  });
  end.min = start.value;

  // ---------- place ----------
  let point: Point | null = e?.at || null;
  let marker: LibreMarker | null = null;
  const mapBox = h('div', { class: 'pin-map' });
  const mapNote = h('p', { class: 'hint', role: 'status' });
  const pinNote = h('p', { class: 'hint' });
  let made: ReturnType<typeof makeMap> | null = null;
  function setPoint(p: Point | null, move = true) {
    point = p && (p.map((n) => Math.round(n * 100) / 100) as Point);
    pinNote.textContent = point
      ? 'Drag the pin, or click the map, to move it. Somewhere in the town is close enough; the exact house isn’t kept.'
      : 'No pin yet. Pick a place from the suggestions, or click the map where it should go.';
    if (!made) return;
    if (!point) {
      marker?.remove();
      marker = null;
      return;
    }
    if (!marker) {
      const el = h('div', { class: 'pin', role: 'img', 'aria-label': 'Pin for this place' });
      marker = new Marker({ element: el, draggable: true, anchor: 'bottom' })
        .setLngLat([point[1], point[0]])
        .addTo(made.map);
      marker.on('dragend', () => {
        const at = marker!.getLngLat().wrap();
        setPoint([at.lat, at.lng], false);
        touched();
      });
    } else marker.setLngLat([point[1], point[0]]);
    if (move) made.map.jumpTo({ center: [point[1], point[0]], zoom: ZOOM[made.type()].town });
  }
  const centre = h(
    'button',
    {
      type: 'button',
      class: 'btn small',
      onclick: () => {
        const c = made!.map.getCenter().wrap();
        setPoint([c.lat, c.lng], false);
        touched();
      },
    },
    'Put the pin in the middle',
  );

  function choose(p: Place & { before?: string }) {
    if (type === 'Sit' || country.value) country.value = p.country || country.value;
    setPoint(p.at);
  }
  async function suggest(text: string) {
    const found = await api.findPlaces(text);
    const seen = new Set<string>();
    const before = app.entries
      .filter(
        (x) =>
          x.at &&
          x !== e &&
          x.place.toLowerCase().startsWith(text.toLowerCase()) &&
          !seen.has(x.place) &&
          seen.add(x.place),
      )
      .slice(0, 3)
      .map((x) => ({ name: x.place, region: '', country: x.country, at: x.at!, before: x.place }));
    // Of several towns with one name, offer those in countries they know first.
    const known = (p: Place) => app.entries.filter((x) => x.country === p.country).length;
    const same = found.filter((p) => p.name === found[0].name).sort((a, b) => known(b) - known(a));
    const all: (Place & { before?: string })[] = [...before, ...same, ...found.filter((p) => !same.includes(p))];
    return all.map((p) => ({
      value: p.before || (p.country === 'USA' ? `${p.name}, ${p.region}` : p.name),
      text: p.name,
      detail: (p.before ? [p.country, 'used before'] : [p.region, p.country]).filter(Boolean).join(', '),
      data: p,
    }));
  }

  // ---------- pets ----------
  let pets = readPets(basis.pets);
  let petsTouched = false;
  const petBox = h('div', { class: 'pets-box' });
  const petChange = () => {
    petsTouched = true;
    touched();
  };
  function drawPets(focusLast = false) {
    const none = h(
      'label',
      { class: 'check' },
      h('input', {
        type: 'checkbox',
        checked: pets.none,
        onchange: (ev: Event) => {
          pets.none = (ev.target as HTMLInputElement).checked;
          petChange();
          drawPets();
        },
      }),
      'House only, no pets',
    );
    const row = (r: PetRow, i: number) => {
      const remove = h(
        'button',
        {
          type: 'button',
          class: 'btn small',
          'aria-label': `Remove ${r.name || r.type || 'this pet'}`,
          onclick: () => {
            pets.rows.splice(i, 1);
            petChange();
            drawPets();
          },
        },
        icon('bin'),
      );
      if (r.text != null)
        return h(
          'div',
          { class: 'pet-row whole' },
          h(
            'label',
            {},
            h('span', {}, 'As written before'),
            h('input', {
              type: 'text',
              value: r.text,
              oninput: (ev: Event) => {
                r.text = (ev.target as HTMLInputElement).value;
                petChange();
              },
            }),
          ),
          remove,
        );
      const kind = combo({
        id: `pet-kind-${i}`,
        value: r.type,
        free: true,
        placeholder: 'What kind?',
        options: PET_TYPES.map((t) => ({ value: t, text: t })),
        changed: (v) => {
          r.type = v.replace(/[(),]/g, '');
          petChange();
        },
      });
      const text = (label: string, key: 'name' | 'breed') =>
        h(
          'label',
          {},
          h('span', {}, label),
          h('input', {
            type: 'text',
            value: r[key],
            oninput: (ev: Event) => {
              r[key] = (ev.target as HTMLInputElement).value.replace(/[(),]/g, '');
              petChange();
            },
          }),
        );
      return h(
        'div',
        { class: 'pet-row' },
        h('div', { class: 'pet-kind' }, h('label', { for: `pet-kind-${i}` }, 'Kind'), kind.box),
        text('Name', 'name'),
        text('Breed, if you like', 'breed'),
        remove,
      );
    };
    petBox.replaceChildren(
      none,
      ...(pets.none
        ? []
        : [
            ...pets.rows.map(row),
            h(
              'div',
              {},
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn',
                  onclick: () => {
                    pets.rows.push({ type: 'Dog', name: '', breed: '' });
                    petChange();
                    drawPets(true);
                  },
                },
                icon('plus'),
                pets.rows.length ? 'Add another pet' : 'Add a pet',
              ),
            ),
          ]),
    );
    if (focusLast) petBox.querySelector<HTMLElement>('.pet-row:last-of-type .pet-kind input')?.focus();
  }
  const petSection = h('section', {}, h('h2', {}, 'Pets'), petBox);

  // ---------- photos ----------
  const picker = h('input', {
    type: 'file',
    multiple: true,
    accept: 'image/*,video/*,.heic,.heif,.mov',
    hidden: true,
    onchange: () => {
      take([...(picker.files || [])]);
      picker.value = '';
    },
  });
  const fresh = h('div', { class: 'grid' });
  const old = h('div', { class: 'grid' });
  const marked = new Set<MediaItem>();
  const trash = h('button', { type: 'button', class: 'btn danger', onclick: removeMarked });
  const oldHead = h('div', { class: 'photos-head flat' });
  // ---------- photos that are in Photos ----------
  const find = h('button', { type: 'button', class: 'btn', onclick: look }, 'Check for photos');
  const findNote = h('span', { class: 'hint', role: 'status' });
  const findRow = h('div', { class: 'row-tools', hidden: true }, find, findNote);
  function drawFind() {
    const { start, end } = values();
    const wrongDays = !start || !end || !!check({ type: 'Home', start, end, place: '-' });
    find.disabled = wrongDays;
    findNote.textContent = wrongDays
      ? 'Set the first and the last day to look in Photos.'
      : picks.length
        ? `${plural(picks.length, 'photo or video', 'photos and videos')} chosen, added when you press Save.`
        : 'Looks in Photos for what was taken on those days.';
  }
  // A full folder has the photos as files, so there it isn't offered.
  api
    .photosState()
    .then((s) => {
      findRow.hidden = !s.may || !(s.light || s.found);
    })
    .catch(() => {});
  async function look() {
    const { start, end, place } = values();
    const some = await suggestDialog(
      { folder: e?.folder || null, start, end, at: point, place },
      new Set(picks.map((p) => p.from.cloud)),
    );
    if (!main.isConnected) return;
    for (const from of some) {
      const caption = captionBox('', from.name);
      const it = { from, caption };
      const el = h(
        'div',
        { class: 'tile new' },
        h(
          'span',
          { class: `ph ${from.kind}` },
          h('img', { src: `/asset/${encodeURIComponent(from.id)}`, alt: from.name }),
        ),
        dont(() => {
          picks.splice(picks.indexOf(it), 1);
          el.remove();
        }),
        caption,
      );
      picks.push(it);
      fresh.append(el);
    }
    if (some.length) {
      drawPhotos();
      touched();
    }
    find.focus();
  }
  const dont = (run: () => void) =>
    h(
      'button',
      {
        type: 'button',
        class: 'tick',
        onclick: () => {
          run();
          drawPhotos();
          touched();
        },
      },
      'Don’t add',
    );
  const drop = h(
    'div',
    { class: 'drop' },
    h(
      'button',
      { type: 'button', class: 'btn', onclick: () => picker.click() },
      icon('plus'),
      'Choose photos and videos',
    ),
    h('span', { class: 'hint' }, 'or drag them here'),
  );
  /** Under each photo. Enter goes to the next one, so a whole row of them can be typed in one go. */
  const captionBox = (value: string, of: string) =>
    h('input', {
      type: 'text',
      class: 'caption-box',
      value,
      maxlength: '500',
      placeholder: 'Caption',
      autocomplete: 'off',
      'aria-label': `Caption for ${of}`,
      oninput: () => touched(),
      onkeydown: (k: KeyboardEvent) => {
        if (k.key !== 'Enter' || k.isComposing) return;
        k.preventDefault(); // it would press Save
        const all = [...main.querySelectorAll<HTMLInputElement>('.caption-box')];
        const to = all[all.indexOf(k.target as HTMLInputElement) + (k.shiftKey ? -1 : 1)];
        to?.focus();
        to?.select();
        to?.closest('.tile')?.scrollIntoView({ block: 'nearest' });
      },
    });
  const newCaptions = () =>
    [...captions].filter(([m, box]) => cleanCaption(box.value) !== (m.caption || '') && e?.media.includes(m));
  const previews: (() => Promise<void>)[] = [];
  let previewing = false;
  async function runPreviews() {
    if (previewing) return;
    previewing = true;
    for (let job = previews.shift(); job; job = previews.shift()) await job().catch(() => {});
    previewing = false;
  }
  function take(files: File[]) {
    const good = files.filter((f) => /\.(jpe?g|png|webp|gif|hei[cf]|mov|mp4|m4v)$/i.test(f.name));
    if (good.length < files.length)
      note(`${plural(files.length - good.length, 'file')} left out: not a photo or video this app can show.`);
    for (const file of good) {
      if (
        adding.some(
          (a) => a.file.name === file.name && a.file.size === file.size && a.file.lastModified === file.lastModified,
        )
      )
        continue;
      const face = h('span', { class: 'ph' }, h('em', {}, file.name));
      const caption = captionBox('', file.name);
      const el = h(
        'div',
        { class: 'tile new' },
        face,
        dont(() => {
          adding.splice(
            adding.findIndex((a) => a.file === file),
            1,
          );
          el.remove();
        }),
        caption,
      );
      adding.push({ file, el, caption });
      fresh.append(el);
      if (/\.(jpe?g|png|webp|gif)$/i.test(file.name))
        previews.push(async () => {
          if (!el.isConnected) return;
          const url = URL.createObjectURL(new Blob([await shrinkBlob(file, 400, 0.75)], { type: 'image/jpeg' }));
          face.replaceChildren(h('img', { src: url, alt: file.name, onload: () => URL.revokeObjectURL(url) }));
        });
    }
    runPreviews();
    drawPhotos();
    touched();
  }
  const freshHead = h('h3', {});
  function drawPhotos() {
    const fresh = adding.length + picks.length;
    freshHead.textContent = fresh ? `${plural(fresh, 'new one')}, added when you press Save` : '';
    const n = e?.media.length || 0;
    trash.hidden = !marked.size;
    trash.textContent = [...marked].every(isAway)
      ? `Take ${plural(marked.size, 'photo')} out`
      : `Move ${plural(marked.size, 'photo')} to the ${trashWord}`;
    oldHead.hidden = !n;
    oldHead.replaceChildren(
      h('h3', {}, `${plural(n, 'photo or video', 'photos and videos')} already here`),
      h('span', { class: 'hint' }, 'Tick any you want to remove. Enter goes from one caption to the next.'),
      trash,
    );
  }
  function drawOld() {
    const typed = new Map(newCaptions().map(([m, box]) => [m, box.value]));
    captions.clear();
    for (const m of e?.media || []) captions.set(m, captionBox(typed.get(m) ?? m.caption ?? '', m.name));
    old.replaceChildren(
      ...(e?.media || []).map((m) => {
        // Only this tile changes, so focus stays on the button and other shares keep going.
        const share = selectButton(e!, m, () => tile.classList.toggle('shared', m.selected));
        const tile = h(
          'div',
          { class: `tile${m.selected ? ' shared' : ''}` },
          h(
            'button',
            {
              type: 'button',
              class: 'open',
              'aria-label': `Open ${m.name}`,
              onclick: () => viewer(e!, e!.media, m, { changed: drawOld }),
            },
            photo(e!, m),
          ),
          h(
            'label',
            { class: 'bin' },
            h('input', {
              type: 'checkbox',
              'aria-label': `Remove ${m.name}`,
              checked: marked.has(m),
              onchange: (ev: Event) => {
                (ev.target as HTMLInputElement).checked ? marked.add(m) : marked.delete(m);
                drawPhotos();
              },
            }),
          ),
          share,
          captions.get(m),
        );
        return tile;
      }),
    );
    drawPhotos();
  }
  async function removeMarked() {
    if (!e?.folder) return;
    const names = [...marked].map((m) => m.name);
    const away = [...marked].filter(isAway);
    const all = away.length === names.length;
    const go = await ask(
      all
        ? `Take ${plural(names.length, 'photo')} out of this entry?`
        : `Move ${plural(names.length, 'photo')} to the ${trashWord}?`,
      [
        h(
          'ul',
          { class: 'names' },
          names.map((n) => h('li', {}, n)),
        ),
        !all && `You can get them back from the ${trashWord}. This happens now, before you press Save.`,
        away.length > 0 &&
          `${all ? 'They are' : `${plural(away.length, 'photo')} of these ${away.length === 1 ? 'is' : 'are'}`} only in Photos, and nothing changes there. ${all ? 'They only leave this entry.' : 'Those only leave this entry.'}`,
      ],
      [
        { text: 'Cancel', value: '' },
        { text: all ? 'Take out' : `Move to the ${trashWord}`, value: 'yes', main: true, danger: true },
      ],
    );
    if (go !== 'yes') return;
    try {
      const r = await api.trashPhotos(e.folder, names);
      e.media = e.media.filter((m) => !r.done.includes(m.name));
      marked.clear();
      drawOld();
      note(
        `${plural(r.done.length, 'photo')} ${all ? 'taken out of this entry' : `moved to the ${trashWord}`}.${r.failed.length ? ` Left in place: ${r.failed.map((f) => `${f.name}: ${f.why}`).join('; ')}` : ''}`,
      );
    } catch (err) {
      problem(err);
    }
  }
  // Drop anywhere on the page. Without this the window would try to open the photo.
  main.addEventListener('dragover', (d) => {
    d.preventDefault();
    drop.classList.add('over');
  });
  main.addEventListener('dragleave', (d) => {
    if (!main.contains(d.relatedTarget as Node)) drop.classList.remove('over');
  });
  main.addEventListener('drop', (d) => {
    d.preventDefault();
    drop.classList.remove('over');
    take([...(d.dataTransfer?.files || [])]);
  });

  // ---------- saving ----------
  const wrong = h('p', { class: 'wrong', role: 'alert' });
  const saveButton = h('button', { type: 'submit', class: 'btn main' }, 'Save');
  function values(): Required<Fields> {
    return {
      type,
      start: start.value,
      end: end.value,
      place: place.value.trim(),
      country: country.value.trim(),
      arrived,
      pets: type !== 'Sit' && !basis.pets ? '' : petsTouched ? writePets(pets) : basis.pets,
      lat: point ? twoPlaces(point[0]) : '',
      lng: point ? twoPlaces(point[1]) : '',
      ours: ours.checked ? 'Yes' : '',
    };
  }
  function changes(): Pick<SaveRequest, 'fields' | 'story'> {
    const now = values();
    const fields = Object.fromEntries(
      Object.entries(now).filter(([k, v]) => !was || v !== basis[k as keyof Fields]),
    ) as Fields;
    // The point is one thing in two columns.
    if (was && ('lat' in fields || 'lng' in fields)) Object.assign(fields, { lat: now.lat, lng: now.lng });
    return { fields, ...(story.value() !== writeStory(readStory(basisStory)) && { story: story.value() }) };
  }
  const dirty = () => {
    const c = changes();
    return (
      adding.length + picks.length > 0 ||
      newCaptions().length > 0 ||
      c.story !== undefined ||
      (was ? Object.keys(c.fields).length > 0 : !!(place.value || start.value || petsTouched))
    );
  };
  function touched() {
    wrong.textContent = '';
    drawBroken();
    drawFind();
    api.setUnsaved(dirty());
  }
  /** Says where a mark is damaged, since nothing can be shared until it is put right. */
  function drawBroken() {
    const lines = brokenMarks(story.value());
    broken.replaceChildren(
      ...(lines.length
        ? [
            h('strong', {}, 'A “Just for us” mark here is damaged'),
            h('p', {}, BROKEN_HELP),
            h(
              'ul',
              {},
              lines.map((l) => h('li', {}, short(l))),
            ),
          ]
        : []),
    );
  }
  app.unsaved = dirty;
  app.mayLeave = async () => {
    if (saving) return false;
    if (
      dirty() &&
      (await ask(
        'Leave without saving?',
        ['What you changed on this page will be lost.'],
        [
          { text: 'Leave without saving', value: 'leave' },
          { text: 'Keep editing', value: '', main: true },
        ],
      )) !== 'leave'
    )
      return false;
    api.setUnsaved(false);
    // Photos may have gone to the Trash from here.
    if (e) accept(await api.load());
    return true;
  };

  async function save() {
    if (saving) return;
    const bad = check({ ...values(), type });
    if (bad) {
      wrong.textContent = bad;
      return;
    }
    saving = true;
    saveButton.disabled = true;
    // Share, the bin boxes and captions were read or aimed at the folder as it was.
    old.inert = true;
    saveButton.textContent = 'Saving';
    try {
      const change = changes();
      const r = await api.saveEntry({ was, ...change, needsFolder: adding.length + picks.length > 0 });
      if (r.conflict) {
        await settle(r.conflict);
        return;
      }
      for (const [m, box] of newCaptions())
        await send(r.folder!, [m.name], { caption: box.value, captionWas: m.caption || '' });
      if (r.folder && picks.length) {
        saveButton.textContent = 'Adding photos';
        try {
          const names = await api.photosAdd(
            r.folder,
            picks.map((p) => p.from),
          );
          for (const [n, name] of names.entries()) {
            const caption = picks[n].caption.value;
            if (cleanCaption(caption)) await api.changePhotos(r.folder, [name], { caption });
          }
        } catch (err) {
          await ask(
            'The photos from Photos weren’t added',
            [reason(err), 'Everything else was saved. You can choose them again from Edit.'],
            [{ text: 'OK', value: '', main: true }],
          );
        }
      }
      let added = 0;
      if (r.folder && adding.length) {
        // A few at a time, so the count moves.
        const failed: string[] = [];
        for (let i = 0; i < adding.length; i += 5) {
          saveButton.textContent = `Adding photos: ${i} of ${adding.length}`;
          const a = await api.addPhotos(
            r.folder,
            adding.slice(i, i + 5).map((x) => x.file),
          );
          added += a.added.length;
          for (const [n, name] of a.names.entries()) {
            const caption = adding[i + n].caption.value;
            if (name && cleanCaption(caption)) await api.changePhotos(r.folder, [name], { caption });
          }
          failed.push(...a.failed.map((f) => f.name));
        }
        if (failed.length)
          await ask(
            'Some photos weren’t added',
            [
              h(
                'ul',
                { class: 'names' },
                failed.map((n) => h('li', {}, n)),
              ),
              'Everything else was saved.',
            ],
            [{ text: 'OK', value: '', main: true }],
          );
      }
      const v = values();
      const id = r.folder || `${v.start} ${v.place}`;
      api.setUnsaved(false);
      app.mayLeave = async () => true;
      app.unsaved = () => false;
      app.view = { ...app.view, page: 'story', id, from: app.view.from };
      const loaded = await api.load();
      accept(loaded);
      if (app.view.page === 'form' || app.root.querySelector('.form-page')) app.render();
      note(was ? 'Saved.' : `Saved. ${v.place}, ${dates({ start: v.start, end: v.end })} is on the timeline.`);
      if (added > 1 || (added && e?.media.length)) {
        const now = app.entries.find((x) => x.id === id);
        if (now) await duplicatesDialog(own(now), true);
      }
    } catch (err) {
      wrong.textContent = reason(err);
      wrong.scrollIntoView({ block: 'nearest' });
    } finally {
      saving = false;
      saveButton.disabled = false;
      old.inert = false;
      saveButton.textContent = 'Save';
    }
  }

  async function remove() {
    if (saving || !e) return;
    const n = e.media.length;
    const parts = [
      n && plural(n, 'photo or video', 'photos and videos'),
      plainStory(e.story).trim() && 'the story',
    ].filter(Boolean);
    const yes = await ask(
      `Delete ${e.place}?`,
      [
        h('p', {}, h('strong', {}, dates(e))),
        parts.length ? `${parts.join(' and ')} will go with it.`.replace(/^t/, 'T') : 'It has no photos and no story.',
        e.folder
          ? `Its folder goes to the ${trashWord}, and you can get it back from there. There is also an Undo button for the next half minute.`
          : 'There is an Undo button for the next half minute.',
      ],
      [
        { text: 'Cancel', value: '' },
        { text: 'Delete this entry', value: 'yes', main: true, danger: true },
      ],
    );
    if (yes !== 'yes') return;
    try {
      await api.deleteEntry({ folder: e.folder, row: e.row, storyHash: e.storyHash });
      api.setUnsaved(false);
      app.mayLeave = async () => true;
      app.view = { ...app.view, page: app.view.from, id: null };
      accept(await api.load());
      note(`${e.place} was deleted.`, {
        text: 'Undo',
        seconds: 30,
        run: async () => {
          const back = await api.undoDelete();
          accept(await api.load());
          note(back ? `${e.place} is back.` : `Too late to undo here. Its folder is in the ${trashWord}.`);
        },
      });
    } catch (err) {
      problem(err);
    }
  }

  /** Something else changed the same things since this page opened. Show both; nothing has been saved yet. */
  async function settle(c: Conflict) {
    if (c.story) {
      const theirs = c.story.text;
      const pick = await ask(
        'This story was changed somewhere else',
        [
          'It was saved in another program while you had it open here. Nothing has been overwritten. Which one do you want to keep?',
          h(
            'div',
            { class: 'versions' },
            h(
              'section',
              {},
              h('h3', {}, 'Yours, from this page'),
              h('div', { class: 'version story', tabindex: '0' }, storyNodes(story.value())),
            ),
            h(
              'section',
              {},
              h('h3', {}, 'The other one, from the folder'),
              h('div', { class: 'version story', tabindex: '0' }, theirs ? storyNodes(theirs) : 'Empty'),
            ),
          ),
        ],
        [
          { text: 'Go back', value: '' },
          { text: 'Use the other one', value: 'theirs' },
          { text: 'Put both in the story', value: 'both' },
          { text: 'Keep mine', value: 'mine', main: true },
        ],
        true,
      );
      if (!pick) return;
      if (pick === 'theirs') story.set(theirs);
      if (pick === 'both') story.set(writeStory([...readStory(theirs), ...readStory(story.value())]));
      was = { ...was!, storyHash: c.story.hash };
      basisStory = theirs;
    }
    if (c.details) {
      const { row, values: theirs } = c.details;
      const mine = values();
      const names: Record<keyof Fields, string> = {
        type: 'Kind',
        start: 'First day',
        end: 'Last day',
        place: 'Place',
        country: 'Country',
        pets: 'Pets',
        arrived: 'Arrived by',
        lat: 'Pin, north',
        lng: 'Pin, east',
        ours: 'Just for us',
      };
      // The list may simply have no pin of its own yet.
      if (!theirs.lat && !theirs.lng) Object.assign(theirs, { lat: basis.lat, lng: basis.lng });
      const differ = (Object.keys(names) as (keyof Fields)[]).filter((k) => mine[k] !== theirs[k]);
      const pick = differ.length
        ? await ask(
            'These details were changed somewhere else',
            [
              'timeline.csv was saved in another program while you had this open. Nothing has been overwritten. Which do you want to keep?',
              h(
                'table',
                { class: 'differ' },
                h('tr', {}, h('th', {}, ''), h('th', {}, 'Yours'), h('th', {}, 'The other one')),
                differ.map((k) =>
                  h(
                    'tr',
                    {},
                    h('th', {}, names[k]),
                    h('td', {}, mine[k] || 'Empty'),
                    h('td', {}, theirs[k] || 'Empty'),
                  ),
                ),
              ),
            ],
            [
              { text: 'Go back', value: '' },
              { text: 'Use the other one', value: 'theirs' },
              { text: 'Keep mine', value: 'mine', main: true },
            ],
            true,
          )
        : 'mine';
      if (!pick) return;
      was = { ...was!, row };
      basis = theirs;
      if (pick === 'theirs') fill(theirs);
    }
    note('Have a look, then press Save again.');
    touched();
  }
  function fill(v: Required<Fields>) {
    type = v.type as EntryType;
    start.value = v.start;
    end.value = v.end;
    place.value = v.place;
    country.value = v.country;
    arrived = v.arrived;
    ours.checked = !!v.ours;
    const press = (box: HTMLElement, n: number) =>
      box.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === n)));
    press(kinds, ['Sit', 'Between', 'Home'].indexOf(type));
    press(arrivals, 1 + (VEHICLES as readonly string[]).indexOf(arrived));
    pets = readPets(v.pets);
    petsTouched = false;
    setPoint(v.lat ? [Number(v.lat), Number(v.lng)] : null);
    drawPets();
    drawType();
  }
  function drawType() {
    petSection.hidden = type !== 'Sit' && !pets.rows.length;
    countryLabel.textContent = type === 'Sit' ? 'Country' : 'Country, if you like';
  }

  // ---------- page ----------
  const field = (label: string, id: string, control: Node) =>
    h('div', { class: 'field' }, h('label', { for: id }, label), control);
  main.append(
    h(
      'form',
      {
        class: 'entry-form',
        novalidate: true,
        onsubmit: (ev: Event) => {
          ev.preventDefault();
          save();
        },
        onkeydown: (k: KeyboardEvent) => {
          if (k.key === 'Enter' && k.target instanceof HTMLInputElement) k.preventDefault();
        },
      },
      h('h1', {}, e ? `Edit ${e.place}` : 'Add a new entry'),
      h('section', {}, h('h2', {}, 'What was it?'), kinds),
      h(
        'section',
        {},
        h('h2', {}, 'When?'),
        h('div', { class: 'fields' }, field('First day', 'start', start), field('Last day', 'end', end)),
        findRow,
      ),
      h(
        'section',
        {},
        h('h2', {}, 'Where?'),
        h(
          'div',
          { class: 'fields' },
          h('div', { class: 'field wide-field' }, h('label', { for: 'place' }, 'Town or village'), placeBox.box),
          h('div', { class: 'field' }, countryLabel, countryBox.box),
        ),
        mapBox,
        mapNote,
        h('div', { class: 'row-tools' }, centre),
        pinNote,
        h('h3', {}, 'How did you get there?'),
        arrivals,
      ),
      petSection,
      h(
        'section',
        {},
        h('h2', {}, 'The story'),
        h(
          'p',
          { class: 'hint' },
          'To keep some words to yourselves, select them and press Just for us. They stay here, and are left out of everything you share.',
        ),
        story.box,
        broken,
        h(
          'label',
          { class: 'check' },
          ours,
          h('span', {}, 'Keep this whole entry just for us, and leave it out of what we share'),
        ),
      ),
      h('section', {}, h('h2', {}, 'Photos and videos'), drop, picker, freshHead, fresh, oldHead, old),
      e &&
        h(
          'section',
          { class: 'delete' },
          h('h2', {}, 'Delete this entry'),
          h('p', { class: 'hint' }, `Takes it off the timeline and moves its folder to the ${trashWord}.`),
          h('button', { type: 'button', class: 'btn danger', onclick: remove }, icon('bin'), 'Delete this entry'),
        ),
      h(
        'div',
        { class: 'save-bar' },
        wrong,
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            onclick: () => go(e ? { page: 'story', id: e.id } : { page: app.view.from }),
          },
          'Cancel',
        ),
        saveButton,
      ),
    ),
  );
  // Placing a pin needs roads and names around it, which the simple map doesn't have.
  try {
    made = makeMap(
      mapBox,
      { center: point ? [point[1], point[0]] : [-55, 40], zoom: point ? 8 : 1 },
      (t) => {
        mapNote.textContent = t;
      },
      () => (app.prefs.mapType === 'satellite' ? 'satellite' : 'street'),
    );
    made.map.on('click', (c) => {
      const at = c.lngLat.wrap();
      setPoint([at.lat, at.lng], false);
      touched();
    });
  } catch {
    // The point of a known town is filled in by its name.
    mapBox.hidden = centre.hidden = true;
    mapNote.textContent = NO_MAP;
  }
  setPoint(point, false);
  drawPets();
  drawType();
  drawOld();
  drawBroken();
  drawFind();
  if (!e) kinds.querySelector('button')?.focus();
  const release = useKeys(e ? 'Editing' : 'Adding', [{ keys: ['Mod+s'], says: 'Save', run: save }, ...story.keys]);
  return () => {
    release();
    story.destroy();
    made?.remove();
    api.setUnsaved(false);
  };
}
