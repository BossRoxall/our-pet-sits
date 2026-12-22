// The few pages that people see without the password. They say nothing about the family.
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
function page(status: number, inside: string, headers: Record<string, string> = {}) {
  const nonce = random().slice(0, 32);
  return new Response(
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Our Pet Sits</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>Our Pet Sits</h1>${inside}</main></body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
        ...headers,
      },
    },
  );
}
// The words can be seen as they are typed: a phrase is easy to get wrong, and hiding it helps nobody here.
const form = `<form method="post" action="/enter"><label for="p">Password</label><input id="p" name="password" type="text" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="200" required autofocus><button>Open</button></form>`;

export const askPassword = (headers = {}) =>
  page(401, `<p>This site is for our friends. Type the password we gave you.</p>${form}`, headers);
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
