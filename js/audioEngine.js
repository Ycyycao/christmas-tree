/**
 * Lightweight Web Audio Engine
 * - Built-in zero-dependency dreamy Christmas Music Box ("Jingle Bells")
 * - Local audio file upload (MP3 / OGG / WAV)
 * - Real-time beat energy output [0..1] for particle reactivity
 */

const JINGLE_BELLS_NOTES = [
  // [frequency Hz, beats]
  [659.25, 1], [659.25, 1], [659.25, 2],
  [659.25, 1], [659.25, 1], [659.25, 2],
  [659.25, 1], [783.99, 1], [523.25, 1.5], [587.33, 0.5], [659.25, 4],
  [698.46, 1], [698.46, 1], [698.46, 1.5], [698.46, 0.5],
  [698.46, 1], [659.25, 1], [659.25, 1], [659.25, 0.5], [659.25, 0.5],
  [659.25, 1], [587.33, 1], [587.33, 1], [659.25, 1], [587.33, 2], [783.99, 2]
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.freqData = null;

    this.mode = 'musicbox'; // 'musicbox' | 'file'
    this.isPlaying = false;

    // Music-box state
    this.noteIndex = 0;
    this.noteTimer = null;
    this.synthBeat = 0;

    // Uploaded audio element
    this.audioEl = new Audio();
    this.audioEl.loop = true;
    this.audioEl.crossOrigin = 'anonymous';
    this.mediaSource = null;
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggle() {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
    return this.isPlaying;
  }

  play() {
    this._ensureContext();
    this.isPlaying = true;

    if (this.mode === 'file') {
      this.audioEl.play().catch((err) => console.warn('Audio play blocked:', err));
    } else {
      this._scheduleNextNote();
    }
  }

  pause() {
    this.isPlaying = false;
    if (this.noteTimer) {
      clearTimeout(this.noteTimer);
      this.noteTimer = null;
    }
    if (this.mode === 'file') {
      this.audioEl.pause();
    }
  }

  loadFile(file) {
    this._ensureContext();
    this.pause();

    const url = URL.createObjectURL(file);
    this.audioEl.src = url;
    this.mode = 'file';

    if (!this.mediaSource) {
      this.mediaSource = this.ctx.createMediaElementSource(this.audioEl);
      this.mediaSource.connect(this.analyser);
    }

    this.play();
    return file.name;
  }

  _scheduleNextNote() {
    if (!this.isPlaying || this.mode !== 'musicbox') return;

    const [freq, beats] = JINGLE_BELLS_NOTES[this.noteIndex];
    this.noteIndex = (this.noteIndex + 1) % JINGLE_BELLS_NOTES.length;

    const now = this.ctx.currentTime;
    const duration = beats * 0.34;

    // Gentle bell-like harmonic pair
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration * 1.45);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.analyser);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration * 1.5);
    osc2.stop(now + duration * 1.5);

    this.synthBeat = 0.85;
    this.noteTimer = setTimeout(() => this._scheduleNextNote(), duration * 1000);
  }

  getBeatLevel() {
    if (!this.isPlaying) {
      this.synthBeat *= 0.9;
      return this.synthBeat;
    }

    if (this.mode === 'file' && this.analyser && this.freqData) {
      this.analyser.getByteFrequencyData(this.freqData);
      let sum = 0;
      const bins = Math.min(20, this.freqData.length);
      for (let i = 0; i < bins; i++) {
        sum += this.freqData[i];
      }
      return Math.min(1, sum / (bins * 180));
    }

    this.synthBeat *= 0.93;
    return this.synthBeat;
  }
}
