// The few pages and pictures that people see without the password. They say nothing about the family.
import touch from '../pictures/apple-touch-icon.png';
import card from '../pictures/card.png';
import favicon from '../pictures/favicon.ico';
import { random } from './env.ts';

const STYLE = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1.25rem;background:#c4115f;color:#22312b;font:1.15rem/1.5 system-ui,sans-serif}
main{width:100%;max-width:27rem;padding:1.6rem;background:#fbfaf3;border-radius:8px}
h1{margin:0 0 .6rem;font-size:1.9rem;line-height:1.15}
p{margin:0 0 1.1rem}
label{display:block;margin-bottom:.35rem;font-weight:700}
input,button{width:100%;min-height:3.2rem;font:inherit;border-radius:6px}
input{padding:0 .8rem;border:2px solid #56645d;background:#fff;color:inherit}
button{margin-top:.9rem;border:0;background:#c4115f;color:#fff;font-weight:700;cursor:pointer}
button:hover{background:#9c0a4a}
:focus-visible{outline:3px solid #1f6f94;outline-offset:2px}
[role=alert]{padding:.7rem .9rem;background:#fff;border-left:4px solid #8a2d0c;color:#8a2d0c;font-weight:700}
`;
function page(status: number, inside: string, headers: Record<string, string> = {}, head = '') {
  const nonce = random().slice(0, 32);
  return new Response(
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Our Pet Sits</title>${head}<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>Our Pet Sits</h1>${inside}</main></body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        vary: 'cookie',
        'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
        ...headers,
      },
    },
  );
}
// The words can be seen as they are typed: a phrase is easy to get wrong, and hiding it helps nobody here.
const form = `<form method="post" action="/enter"><label for="p">Password</label><input id="p" name="password" type="text" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="200" required autofocus><button>Open</button></form>`;

/** What a message shows when someone sends the link: the same card for everyone. */
const SAYS = 'Stories and photos for our friends. You need the password we gave you.';
const preview = (at: string) =>
  `<meta name="description" content="${SAYS}"><meta property="og:type" content="website"><meta property="og:title" content="Our Pet Sits"><meta property="og:description" content="${SAYS}"><meta property="og:url" content="${at}/"><meta property="og:image" content="${at}/card.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A paw print"><meta name="twitter:card" content="summary_large_image">`;
export const PICTURES: Record<string, [ArrayBuffer, string]> = {
  '/card.png': [card, 'image/png'],
  '/apple-touch-icon.png': [touch, 'image/png'],
  '/apple-touch-icon-precomposed.png': [touch, 'image/png'],
  '/favicon.ico': [favicon, 'image/x-icon'],
};
// Anyone may show these, including a messaging app that puts them on a page of its own.
export function picture(r: Request, path: string) {
  const [bytes, type] = PICTURES[path];
  return new Response(r.method === 'HEAD' ? null : bytes, {
    headers: {
      'content-type': type,
      'content-length': String(bytes.byteLength),
      'cache-control': 'public, max-age=86400',
      'cross-origin-resource-policy': 'cross-origin',
    },
  });
}

// 200, not 401: Apple's link previews, which iMessage uses, show nothing for a page that answers with an error.
export const askPassword = (at: string, headers = {}) =>
  page(200, `<p>This site is for our friends. Type the password we gave you.</p>${form}`, headers, preview(at));
export const wrongPassword = () =>
  page(
    401,
    `<p role="alert">That isn’t the password. It is a few words with spaces between them. Capitals don’t matter.</p>${form}`,
  );
export const tooMany = () =>
  page(429, '<p role="alert">There have been too many tries. Please wait an hour, then try again.</p>', {
    'retry-after': '3600',
  });
export const closed = (headers = {}) => page(503, '<p>There is nothing to see here at the moment.</p>', headers);
export const broken = () => page(503, '<p>Something isn’t working. Please try again in a few minutes.</p>');
