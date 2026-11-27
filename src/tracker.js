// YIN thresholds (lower is stricter). Starting a note needs a clearly periodic
// frame; once a note is going, weaker frames may continue it, so held notes
// don't flicker on and off.
const START_THRESHOLD = 0.15;
const KEEP_THRESHOLD = 0.3;
const CONFIRM_MS = 60;  // a new note or a big leap must hold this long to count
const CONFIRM_FRAMES = 3; // ...over at least this many frames
const GAP_MS = 50;      // a candidate survives missed frames up to this long
const JUMP = 2;         // semitones; larger moves need confirming
const AGREE = 1;        // semitones; frames this close count as the same candidate
const MEDIAN_MS = 50;   // median over this much recent input kills one-frame spikes
const HOLD_MS = 100;    // dropouts shorter than this keep the last pitch
const WOBBLE = 0.3;     // semitones; smoothing is full strength below this and fades above it

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Turns raw per-frame detections (fractional MIDI numbers or null) into a
 * steady trace:
 *
 * - A note only starts, and only leaps by more than JUMP semitones, once the
 *   new pitch has held for CONFIRM_MS. Shorter excursions (octave errors,
 *   consonants, clicks) are ignored.
 * - A short median removes single-frame spikes, then exponential smoothing
 *   with time constant `smoothMs` removes jitter. The smoothing is adaptive:
 *   full strength for wobble under WOBBLE semitones, much weaker for larger
 *   moves, so the trace is steady on a held note yet reaches a new pitch
 *   quickly. Confirmed leaps snap.
 * - Dropouts shorter than HOLD_MS hold the last pitch instead of breaking the trace.
 */
export class PitchTracker {
  constructor(smoothMs = 60) {
    this.smoothMs = smoothMs;
    this.reset();
  }

  reset() {
    this.value = null;
    this.lastT = null;
    this.lastVoicedT = -Infinity;
    this.recent = [];     // accepted frames { t, midi } for the median
    this.candidate = [];  // frames of a pending onset or leap
  }

  /** YIN threshold to use for the next frame. */
  get threshold() {
    return this.value == null ? START_THRESHOLD : KEEP_THRESHOLD;
  }

  /** Feeds one frame; returns the smoothed pitch, or null for silence. */
  update(t, raw) {
    const dt = this.lastT == null ? Infinity : t - this.lastT;
    this.lastT = t;

    // A missed frame (raw null) changes nothing here: it doesn't cancel a
    // pending candidate (collect() drops stale ones) and the hold below ends
    // the note if it lasts.
    if (raw == null) {
      // nothing to add
    } else if (this.value == null || Math.abs(raw - this.value) > JUMP) {
      const confirmed = this.collect(t, raw);
      if (confirmed != null) {
        this.value = confirmed;
        this.recent = this.candidate;
        this.candidate = [];
        this.lastVoicedT = t;
      }
    } else {
      this.candidate = [];
      this.lastVoicedT = t;
      this.recent.push({ t, midi: raw });
      while (this.recent.length > 3 && t - this.recent[0].t > MEDIAN_MS) this.recent.shift();
      const target = median(this.recent.map((p) => p.midi));
      const far = (target - this.value) / WOBBLE;
      const tau = this.smoothMs / (1 + far * far);
      const k = tau > 0 ? 1 - Math.exp(-dt / tau) : 1;
      this.value += (target - this.value) * k;
    }

    if (this.value != null && t - this.lastVoicedT > HOLD_MS) {
      this.value = null;
      this.recent = [];
    }
    return this.value;
  }

  /** Adds a frame to the pending candidate; returns its pitch once it has held long enough. */
  collect(t, raw) {
    const last = this.candidate[this.candidate.length - 1];
    if (last && (t - last.t > GAP_MS || Math.abs(raw - median(this.candidate.map((p) => p.midi))) > AGREE)) {
      this.candidate = [];
    }
    this.candidate.push({ t, midi: raw });
    if (t - this.candidate[0].t < CONFIRM_MS || this.candidate.length < CONFIRM_FRAMES) return null;
    return median(this.candidate.map((p) => p.midi));
  }
}
