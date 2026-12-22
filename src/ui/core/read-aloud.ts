// Reads a story with the computer's own voice, one paragraph at a time.
import { h, icon } from './dom.ts';

export function reader(paras: HTMLElement[]) {
  if (!('speechSynthesis' in window) || !paras.length) return null;
  const synth = window.speechSynthesis;
  let at = 0;
  let state: 'off' | 'on' | 'paused' = 'off';
  let run = 0;
  const main = h('button', {
    class: 'btn main',
    onclick: () => (state === 'on' ? pause() : state === 'paused' ? resume() : speak(0)),
  });
  const again = h('button', { class: 'btn', onclick: () => stop() }, 'Stop');
  const draw = () => {
    main.replaceChildren(
      icon(state === 'on' ? 'pause' : 'play'),
      state === 'on' ? 'Pause' : state === 'paused' ? 'Carry on reading' : 'Read it to me',
    );
    again.hidden = state === 'off';
    paras.forEach((p, i) => p.classList.toggle('reading', state !== 'off' && i === at));
  };
  /** Long pieces can be cut off by some voices, so send a few sentences at a time. */
  const pieces = (text: string) =>
    (text.match(/[^.!?]+[.!?]*["”’)]*\s*/g) || [text]).reduce<string[]>((a, s) => {
      if (a.length && a[a.length - 1].length + s.length < 220) a[a.length - 1] += s;
      else a.push(s);
      return a;
    }, []);
  function speak(i: number) {
    const mine = ++run;
    synth.cancel();
    at = i;
    state = 'on';
    draw();
    paras[i].scrollIntoView({ block: 'center', behavior: 'smooth' });
    const voices = synth.getVoices().filter((v) => v.localService);
    const voice =
      voices.find((v) => v.default && v.lang.startsWith('en')) ||
      voices.find((v) => v.lang === 'en-GB') ||
      voices.find((v) => v.lang.startsWith('en'));
    const list = pieces(paras[i].textContent || '');
    list.forEach((text, n) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      u.rate = 0.95;
      if (n === list.length - 1)
        u.onend = () => {
          if (mine === run) {
            if (paras[i + 1]) speak(i + 1);
            else stop();
          }
        };
      synth.speak(u);
    });
  }
  function pause() {
    state = 'paused';
    synth.pause();
    draw();
  }
  function resume() {
    state = 'on';
    synth.resume();
    draw();
  }
  function stop() {
    run++;
    state = 'off';
    synth.resume();
    synth.cancel();
    draw();
  }
  draw();
  return { controls: h('div', { class: 'tools voice' }, main, again), stop };
}
