// Synthesized Web Audio sound effects for ClassQuiz.
// Zero audio files, zero external requests, instant response, mute persisted locally.

const PREF_MUTE_KEY = "classquiz_sound_muted";

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = this._readMutePref();
  }

  _readMutePref() {
    try {
      return localStorage.getItem(PREF_MUTE_KEY) === "1";
    } catch {
      return false;
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    try {
      if (this.muted) {
        localStorage.setItem(PREF_MUTE_KEY, "1");
      } else {
        localStorage.removeItem(PREF_MUTE_KEY);
      }
    } catch {
      // ignore
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.playTap();
    }
    return this.muted;
  }

  _ensureContext() {
    if (this.muted) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  _tone(freq, startOffset, duration, type = "sine", peakGain = 0.09, endFreq = null) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq != null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peakGain, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // ignore audio glitches
    }
  }

  playTap() {
    this._tone(440, 0, 0.045, "sine", 0.035);
  }

  playFlip() {
    this._tone(340, 0, 0.06, "sine", 0.04, 520);
  }

  playCorrect() {
    this._tone(523.25, 0, 0.11, "triangle", 0.09);
    this._tone(659.25, 0.075, 0.16, "triangle", 0.1);
  }

  playStreak() {
    this._tone(523.25, 0, 0.1, "triangle", 0.085);
    this._tone(659.25, 0.065, 0.11, "triangle", 0.095);
    this._tone(783.99, 0.13, 0.2, "triangle", 0.11);
  }

  playCelebration() {
    this._tone(523.25, 0, 0.1, "triangle", 0.085);
    this._tone(659.25, 0.07, 0.1, "triangle", 0.09);
    this._tone(783.99, 0.14, 0.11, "triangle", 0.095);
    this._tone(1046.5, 0.21, 0.28, "sine", 0.11);
  }

  playWrong() {
    this._tone(185, 0, 0.15, "triangle", 0.09, 118);
  }

  playTimeUp() {
    this._tone(440, 0, 0.12, "triangle", 0.08);
    this._tone(349.23, 0.11, 0.14, "triangle", 0.08);
    this._tone(261.63, 0.23, 0.24, "sine", 0.09);
  }
}

export const sound = new SoundEngine();
