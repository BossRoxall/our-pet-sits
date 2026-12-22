// Passwords for friends: four ordinary words, easy to say over the telephone and hard to guess.
import { plainPhrase, weakPhrase } from '../../../shared/site.ts';
import { app } from '../../core/state.ts';

const WORDS =
  `acorn almond amber anchor apple apron arrow autumn bacon badge bagel ballad balloon bamboo banjo barley basil basket beacon beetle berry bicycle biscuit blanket blossom
bonfire bonnet bottle bramble bread breeze brick bridge bronze brook broom bubble bucket buckle bugle butter button cabin cactus candle canoe canvas caramel caravan cardigan carpet carrot
castle cedar cello chalk cheese cherry chess chestnut chimney cider cinema cinnamon circle clarinet clay clock clover cobble cocoa coconut compass concert copper coral cork cotton cottage
cousin cradle crayon cricket crimson crocus crumpet crystal cuckoo cupboard curtain cushion custard cymbal daffodil dahlia daisy dancer dewdrop diamond dinner doorbell dragon drum dumpling
easel echo elbow elder embers emerald engine envelope falcon feather fennel fiddle finch fireside flannel flask flint flower flute forest fossil fountain foxglove freckle frost fudge gallery
garden garlic garnet gazebo gentle geranium giant ginger glacier glider glove goblet golden goose granite grape gravel guitar hammock hamper harbour harvest hatter hazel heather hedge helmet
herring hilltop hollow honey hornet hopscotch iceberg igloo indigo inkwell island ivory jacket jasmine jelly jigsaw jumper juniper kayak kettle keyhole kingfisher kitchen kite ladder lagoon
lantern larch lavender leather lemon lentil library lighthouse lilac linen lobster locket lolly lupin magnet magpie mallet mango maple marble marigold market marmalade meadow medal melon
midnight mint mirror mitten monsoon moonbeam mosaic muffin mulberry mustard napkin nectar needle nettle noodle nutmeg oatmeal ocean olive onion opal orange orchard orchid organ otter paddle
pancake pansy paper parade parcel parsley pastry peach peanut pearl pebble pelican pencil pendant pepper piano pickle picnic pigeon pillow pinecone planet plaster plum pocket polka poppy
porridge postcard potter prairie primrose pudding puddle pumpkin purple quarry quartz quill quilt rabbit radish raisin rambler raspberry ribbon riddle river robin rocket rosemary rowan ruby
saddle saffron sailor salmon sandal sapphire saucer scarf scarlet scooter seashell shadow shamrock shepherd silver skipper skylark slipper snowdrop sofa sparrow spinach spiral sponge spoon
squirrel starling steeple sticker stocking stove strawberry sugar summit sundial sunset swallow syrup table tambourine tangerine tapestry tartan teacup teapot thimble thistle thunder ticket
timber toffee tomato topaz tractor treacle treasure trellis trinket trumpet tulip tunnel turnip turquoise umbrella vanilla velvet village vinegar violet violin waffle wagon walnut walrus
waterfall weaver whisker whistle willow window winter wizard woodland woollen yellow yoghurt zebra zigzag`.split(/\s+/);

/** Any number below `n`, each as likely as the next. */
function pick(n: number) {
  const most = Math.floor(2 ** 32 / n) * n;
  for (;;) {
    const [x] = crypto.getRandomValues(new Uint32Array(1));
    if (x < most) return x % n;
  }
}
export function newPhrase(): string {
  const words = new Set<string>();
  while (words.size < 4) words.add(WORDS[pick(WORDS.length)]);
  return [...words].join(' ');
}
/** Why a password won't do, or ''. Pets and places are the first things that someone who has seen the site would try. */
export function weak(phrase: string): string {
  const plain = weakPhrase(phrase);
  if (plain) return plain;
  const known = new Set(
    app.entries.flatMap((e) => plainPhrase([e.place, e.country, ...e.who.map((w) => w.name)].join(' ')).split(' ')),
  );
  const others = new Set(
    plainPhrase(phrase)
      .split(' ')
      .filter((w) => !known.has(w)),
  );
  return others.size < 3
    ? 'That has names of pets or places that are on the site, so it would be easy to guess. Use at least three words that have nothing to do with it.'
    : '';
}
