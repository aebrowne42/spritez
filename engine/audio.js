// Sound files, plus simple generated beeps so a game can have sound before it has any files.
let context;
let master;
const buffers = new Map();

function ready() {
  if (!context) {
    context = new AudioContext();
    master = context.createGain();
    master.connect(context.destination);
    const wake = () => context.resume();
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
  }
  return context;
}

class Audio {
  resolve = (path) => path;
  playing = new Set();

  load(path) {
    if (!buffers.has(path)) {
      buffers.set(path, fetch(this.resolve(path)).then((r) => { if (!r.ok) throw new Error(); return r.arrayBuffer(); })
        .then((b) => ready().decodeAudioData(b))
        .catch(() => { console.error(`Could not load the sound "${path}"`); return null; }));
    }
    return buffers.get(path);
  }

  /** Load sounds ahead, so that the very first one is not late. */
  prepare(...paths) { for (const p of paths.flat()) this.load(p); }

  /** Play a sound file. Returns { stop(), volume, playing }. */
  play(path, { volume = 1, loop = false, pitch = 1 } = {}) {
    const c = ready();
    const gain = c.createGain();
    gain.gain.value = volume;
    gain.connect(master);
    const handle = {
      stopped: false,
      stop() { this.stopped = true; this.source?.stop(); gain.disconnect(); audio.playing.delete(this); },
      get volume() { return gain.gain.value; },
      set volume(v) { gain.gain.value = v; },
      get playing() { return audio.playing.has(this); },
    };
    this.playing.add(handle);
    this.load(path).then((buffer) => {
      if (!buffer || handle.stopped) return;
      const source = handle.source = c.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      source.playbackRate.value = pitch;
      source.connect(gain);
      source.onended = () => { this.playing.delete(handle); gain.disconnect(); };
      source.start();
    });
    return handle;
  }

  /** A generated sound: slides from one pitch to another. */
  beep({ from = 440, to = from, time = 0.12, volume = 0.2, wave = 'square' } = {}) {
    const c = ready();
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.type = wave;
    o.frequency.setValueAtTime(Math.max(1, from), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + time);
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + time);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + time);
  }

  stopAll() { for (const h of [...this.playing]) h.stop(); }
  pause() { context?.suspend(); }
  resume() { context?.resume(); }
}

export const audio = new Audio();
