"use client";
/**
 * Audio feedback, like a real scanner: a short high beep for a good scan, a
 * low double-buzz for a failure. A cashier works with eyes on the product,
 * not the screen, so sound is the primary confirmation channel. WebAudio
 * synthesis means no audio files to load.
 */
let ctx: AudioContext | null = null;

function tone(freq: number, ms: number, when = 0, type: OscillatorType = "sine", gain = 0.08) {
  if (typeof window === "undefined") return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + ms / 1000 + 0.02);
  } catch {
    /* audio is a nicety, never a failure */
  }
}

export const beepOk = () => tone(1760, 70, 0, "square", 0.04);
export const beepCart = () => {
  tone(1320, 70);
  tone(1760, 90, 0.08);
  tone(2093, 120, 0.17);
};
export const beepError = () => {
  tone(220, 120, 0, "sawtooth", 0.05);
  tone(196, 160, 0.14, "sawtooth", 0.05);
};
export const chime = () => {
  tone(1047, 120);
  tone(1319, 120, 0.1);
  tone(1568, 260, 0.2);
};
