/** Tony's two sounds, made here. The sound device is held only while one plays. */
import { catSoundsOn } from "./lookSettings";

let open: AudioContext | null = null;

function letGo() {
  const context = open;
  open = null;
  void context?.close().catch(() => {});
}

/** How late after its sound a device that never ran is given up. */
const LATE_MS = 500;

/**
 * Plays what `make` builds. It gives back the node whose end is the end of the sound.
 * A device can start suspended, as after a treat, when the click is long past: its sound never
 * ends, so it is let go after `ms`.
 */
function sound(ms: number, make: (context: AudioContext) => AudioScheduledSourceNode) {
  if (!catSoundsOn() || document.hidden) return;
  letGo();
  try {
    const context = new AudioContext();
    open = context;
    const done = () => {
      if (open === context) letGo();
    };
    make(context).onended = done;
    void context.resume().catch(() => {});
    setTimeout(() => {
      if (context.state !== "running") done();
    }, ms + LATE_MS);
  } catch {
    // No sound device: he is silent.
    letGo();
  }
}

export function meow() {
  sound(660, (c) => {
    const t = c.currentTime;
    const voice = c.createOscillator();
    voice.type = "sawtooth";
    voice.frequency.setValueAtTime(430, t);
    voice.frequency.linearRampToValueAtTime(690, t + 0.16);
    voice.frequency.linearRampToValueAtTime(610, t + 0.34);
    voice.frequency.exponentialRampToValueAtTime(380, t + 0.62);
    const vibrato = c.createOscillator();
    const depth = c.createGain();
    vibrato.frequency.value = 7;
    depth.gain.value = 9;
    vibrato.connect(depth).connect(voice.frequency);
    const loud = c.createGain();
    // Two mouth resonances that open and close.
    for (const [from, to, q, level] of [
      [700, 1500, 5, 1],
      [1900, 2600, 8, 0.5],
    ]) {
      const mouth = c.createBiquadFilter();
      const part = c.createGain();
      mouth.type = "bandpass";
      mouth.Q.value = q;
      part.gain.value = level;
      mouth.frequency.setValueAtTime(from * 0.6, t);
      mouth.frequency.linearRampToValueAtTime(to, t + 0.22);
      mouth.frequency.linearRampToValueAtTime(from * 0.7, t + 0.6);
      voice.connect(mouth).connect(part).connect(loud);
    }
    loud.gain.setValueAtTime(0, t);
    loud.gain.linearRampToValueAtTime(0.16, t + 0.07);
    loud.gain.setValueAtTime(0.15, t + 0.3);
    loud.gain.linearRampToValueAtTime(0, t + 0.64);
    loud.connect(c.destination);
    voice.start(t);
    vibrato.start(t);
    voice.stop(t + 0.66);
    vibrato.stop(t + 0.66);
    return voice;
  });
}

export function purr() {
  sound(1300, (c) => {
    const t = c.currentTime;
    const noise = c.createBufferSource();
    const buffer = c.createBuffer(1, Math.round(c.sampleRate * 1.3), c.sampleRate);
    const data = buffer.getChannelData(0);
    // Low noise, beating 25 times a second.
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      low = 0.96 * low + 0.04 * (Math.random() * 2 - 1);
      data[i] = low * (0.5 + 0.5 * Math.sin(2 * Math.PI * 25 * (i / c.sampleRate))) ** 3 * 6;
    }
    noise.buffer = buffer;
    const loud = c.createGain();
    loud.gain.setValueAtTime(0, t);
    loud.gain.linearRampToValueAtTime(0.22, t + 0.2);
    loud.gain.linearRampToValueAtTime(0, t + 1.3);
    noise.connect(loud).connect(c.destination);
    noise.start(t);
    return noise;
  });
}
