/**
 * Cute Animal Crossing / Undertale-style procedural voice & cozy UI sound effects
 * using pure Web Audio API (zero external audio files needed!).
 */
const MUTE_KEY = 'tabula_rasa_mute_v1';

// Soft pentatonic frequencies in Hz (warm, gentle, never harsh)
const MOOD_PROFILES = {
  happy: { baseFreq: 510, range: 130, wave: 'triangle', duration: 0.052, gain: 0.058 },
  flustered: { baseFreq: 530, range: 150, wave: 'sine', duration: 0.044, gain: 0.055 },
  surprised: { baseFreq: 560, range: 160, wave: 'triangle', duration: 0.045, gain: 0.058 },
  curious: { baseFreq: 440, range: 95, wave: 'sine', duration: 0.05, gain: 0.052 },
  neutral: { baseFreq: 405, range: 65, wave: 'triangle', duration: 0.048, gain: 0.046 },
  confused: { baseFreq: 395, range: 110, wave: 'triangle', duration: 0.052, gain: 0.048 },
  thinking: { baseFreq: 380, range: 50, wave: 'sine', duration: 0.046, gain: 0.04 },
  sad: { baseFreq: 325, range: 45, wave: 'sine', duration: 0.068, gain: 0.044 },
  grudge: { baseFreq: 290, range: 35, wave: 'sawtooth', duration: 0.042, gain: 0.024 },
};

// Gentle nostalgic 3/4 carousel music-box waltz (pure frequencies in Hz, A minor / C major shimmer)
const CAROUSEL_MELODY = [
  { f: 659.25, b: 329.63, beats: 1 }, // E5 + E4
  { f: 783.99, b: null, beats: 1 },   // G5
  { f: 987.77, b: null, beats: 1 },   // B5
  { f: 880.00, b: 220.00, beats: 1 }, // A5 + A3
  { f: 783.99, b: null, beats: 1 },   // G5
  { f: 659.25, b: null, beats: 1 },   // E5
  { f: 587.33, b: 293.66, beats: 1 }, // D5 + D4
  { f: 659.25, b: null, beats: 1 },   // E5
  { f: 783.99, b: null, beats: 1 },   // G5
  { f: 659.25, b: 261.63, beats: 2 }, // E5 + C4 (linger)
  { f: 523.25, b: null, beats: 1 },   // C5
  { f: 587.33, b: 246.94, beats: 1 }, // D5 + B3
  { f: 659.25, b: null, beats: 1 },   // E5
  { f: 783.99, b: null, beats: 1 },   // G5
  { f: 659.25, b: 220.00, beats: 1 }, // E5 + A3
  { f: 587.33, b: null, beats: 1 },   // D5
  { f: 523.25, b: null, beats: 1 },   // C5
  { f: 493.88, b: 196.00, beats: 1 }, // B4 + G3
  { f: 587.33, b: null, beats: 1 },   // D5
  { f: 659.25, b: null, beats: 1 },   // E5
  { f: 523.25, b: 220.00, beats: 2 }, // C5 + A3
  { f: null, b: null, beats: 1 },     // gentle breath
];

export class VoiceSynth {
  constructor() {
    this.ctx = null;
    this.muted = this.loadMuted();
    this.lastBlipTime = 0;
    this._musicTimer = null;
    this._musicPlaying = false;
    this._musicStartedAt = 0;
    this._musicDurationMs = 0;
    this._musicStep = 0;
    this._musicOnStop = null;
  }

  loadMuted() {
    try {
      return localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  setMuted(val) {
    this.muted = Boolean(val);
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // Ignore
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    if (!this.muted) this.playChime('pop');
    return this.muted;
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Plays a tiny expressive syllable blip synced to a typed character.
   */
  playCharBlip(char, mood = 'neutral', progress = 0.5, isQuestion = false) {
    if (this.muted) return;
    if (!char || /[\s.,!?;:()\-…"']/.test(char)) return;

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    if (now - this.lastBlipTime < 0.048) return;
    this.lastBlipTime = now;

    const profile = MOOD_PROFILES[mood] || MOOD_PROFILES.neutral;

    // Deterministic pitch variation per character so words feel organically voiced
    const code = char.toLowerCase().charCodeAt(0);
    const vowelBoost = 'aeiouáéíóúâêôãõ'.includes(char.toLowerCase()) ? 1.07 : 0.96;
    const step = ((code * 17) % 7) / 6;
    let freq = (profile.baseFreq + step * profile.range) * vowelBoost;

    // Slight inquisitive lift near the end of questions!
    if (isQuestion && progress > 0.72) {
      freq *= 1 + (progress - 0.72) * 0.45;
    }
    // Slight sad drop at the end of sad lines
    if (mood === 'sad' && progress > 0.7) {
      freq *= 1 - (progress - 0.7) * 0.22;
    }

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = profile.wave;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * (mood === 'curious' ? 1.04 : 0.98), now + profile.duration);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(mood === 'grudge' ? 1100 : 2100, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(profile.gain, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + profile.duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + profile.duration + 0.01);
  }

  /**
   * Plays cozy minimalist UI chimes & playful ball bounce/kick SFX.
   */
  playChime(kind = 'pop') {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;

    if (kind === 'kick' || kind === 'bounce') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const startFreq = kind === 'kick' ? 210 : 320;
      const endFreq = kind === 'kick' ? 480 : 190;
      const dur = kind === 'kick' ? 0.11 : 0.085;

      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(kind === 'kick' ? 0.09 : 0.055, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
      return;
    }

    if (kind === 'chalk') {
      // Soft pencil/chalk stroke blip for easel drawing & floor tic-tac-toe
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const base = 760 + Math.random() * 240;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * 0.78, now + 0.055);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400, now);
      filter.Q.setValueAtTime(1.8, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.036, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
      return;
    }

    if (kind === 'crank') {
      // Tiny music-box wind-up ratchet clicks
      for (let i = 0; i < 3; i++) {
        const start = now + i * 0.09;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(620 + i * 55, start);
        osc.frequency.exponentialRampToValueAtTime(280, start + 0.025);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.028, start + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.032);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.038);
      }
      return;
    }

    if (kind === 'thud') {
      // Screen-bonk impact when she hurls a block at the camera!
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(175, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.16);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.18);
      return;
    }

    const notes =
      kind === 'letter'
        ? [523.25, 659.25, 783.99] // C5-E5-G5 warm mail arrival
        : kind === 'learn' || kind === 'win'
          ? [587.33, 739.99, 880.0] // D5-F#5-A5 soft sparkle
          : kind === 'lose'
            ? [440.0, 392.0, 329.63] // gentle descending sigh
            : kind === 'grudge'
              ? [293.66, 246.94] // D4-B3 tiny sulk
              : [520];

    notes.forEach((freq, i) => {
      const start = now + i * 0.085;
      const dur = 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.065, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.01);
    });
  }

  /**
   * Plays one glassy celesta / music-box tine note (sine fundamental + quiet bell overtone).
   */
  _playMusicBoxNote(freq, gainLevel = 0.042, decaySec = 0.95) {
    if (this.muted || !freq) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    const fund = ctx.createOscillator();
    const over = ctx.createOscillator();
    const gFund = ctx.createGain();
    const gOver = ctx.createGain();

    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, now);

    over.type = 'triangle';
    over.frequency.setValueAtTime(freq * 2.0, now);

    gFund.gain.setValueAtTime(0.0001, now);
    gFund.gain.linearRampToValueAtTime(gainLevel, now + 0.01);
    gFund.gain.exponentialRampToValueAtTime(0.0001, now + decaySec);

    gOver.gain.setValueAtTime(0.0001, now);
    gOver.gain.linearRampToValueAtTime(gainLevel * 0.24, now + 0.007);
    gOver.gain.exponentialRampToValueAtTime(0.0001, now + decaySec * 0.42);

    fund.connect(gFund);
    gFund.connect(ctx.destination);
    over.connect(gOver);
    gOver.connect(ctx.destination);

    fund.start(now);
    over.start(now);
    fund.stop(now + decaySec + 0.03);
    over.stop(now + decaySec * 0.46 + 0.03);
  }

  /**
   * Starts the miniature Carousel Music Box waltz with authentic spring wind-down ritardando ("until it stops").
   */
  startMusicBox(durationSec = 28, onStop = null) {
    this.stopMusicBox(false);
    this._musicPlaying = true;
    this._musicStartedAt = Date.now();
    this._musicDurationMs = Math.max(6, durationSec) * 1000;
    this._musicStep = 0;
    this._musicOnStop = typeof onStop === 'function' ? onStop : null;

    const tickNote = () => {
      if (!this._musicPlaying) return;
      const elapsed = Date.now() - this._musicStartedAt;
      const progress = elapsed / this._musicDurationMs;
      if (progress >= 1) {
        const cb = this._musicOnStop;
        this.stopMusicBox(false);
        if (cb) cb();
        return;
      }

      const item = CAROUSEL_MELODY[this._musicStep % CAROUSEL_MELODY.length];
      this._musicStep += 1;

      // Gentle spring wind-down during the final 28% (tempo slows & volume softens naturally!)
      const windDown = progress > 0.72 ? (progress - 0.72) / 0.28 : 0;
      const tempoMult = 1 + windDown * windDown * 1.15;
      const volMult = Math.max(0.32, 1 - windDown * 0.55);

      if (item.f) {
        this._playMusicBoxNote(item.f, 0.040 * volMult, 0.92 * tempoMult);
      }
      if (item.b) {
        this._playMusicBoxNote(item.b, 0.022 * volMult, 1.15 * tempoMult);
      }

      const baseBeatMs = 430;
      const nextDelayMs = Math.round(baseBeatMs * item.beats * tempoMult);
      this._musicTimer = setTimeout(tickNote, nextDelayMs);
    };

    this._musicTimer = setTimeout(tickNote, 180);
  }

  stopMusicBox(fireCallback = false) {
    if (this._musicTimer) {
      clearTimeout(this._musicTimer);
      this._musicTimer = null;
    }
    const cb = fireCallback ? this._musicOnStop : null;
    this._musicPlaying = false;
    this._musicOnStop = null;
    if (cb) cb();
  }

  isMusicBoxPlaying() {
    return this._musicPlaying;
  }
}
