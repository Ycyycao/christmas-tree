/**
 * MediaPipe Hands Gesture Tracker
 * Recognizes: FIST, OPEN (5 fingers), OK, THUMBS_UP (Photo Wall), COUNT_1, COUNT_2, COUNT_3
 * Includes scale-invariant finger geometry + multi-frame debounce stability.
 */

const STABLE_FRAMES = 6;

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export class HandTracker {
  constructor({ videoEl, canvasEl, onGesture, onHandMove, onPointerUpdate, onStatusChange }) {
    this.videoEl = videoEl;
    this.canvasEl = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.onGesture = onGesture;
    this.onHandMove = onHandMove;
    this.onPointerUpdate = onPointerUpdate;
    this.onStatusChange = onStatusChange;

    this.hands = null;
    this.camera = null;
    this.isRunning = false;

    this.candidateGesture = 'NONE';
    this.candidateFrames = 0;
    this.stableGesture = 'NONE';
    this.isPinching = false;
  }

  async start() {
    if (this.isRunning) return true;

    if (!window.Hands || !window.Camera) {
      this.onStatusChange?.('offline', 'MediaPipe 未加载，请使用键盘/点击控制');
      return false;
    }

    try {
      this.onStatusChange?.('loading', '正在启动摄像头...');

      const handsVersion = '0.4.1675469240';
      this.hands = new window.Hands({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/hands@${handsVersion}/${file}`
      });

      this.hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: 0.65,
        minTrackingConfidence: 0.6
      });

      this.hands.onResults((results) => this._handleResults(results));

      this.camera = new window.Camera(this.videoEl, {
        onFrame: async () => {
          if (this.hands && this.videoEl.readyState >= 2) {
            await this.hands.send({ image: this.videoEl });
          }
        },
        width: 320,
        height: 240
      });

      await this.camera.start();
      this.isRunning = true;
      this.onStatusChange?.('online', '摄像头已就绪 · 请比出手势');
      return true;
    } catch (err) {
      console.warn('Camera/MediaPipe start failed:', err);
      this.onStatusChange?.('offline', '无法访问摄像头 · 可用键盘/点击体验');
      return false;
    }
  }

  stop() {
    if (this.camera) {
      this.camera.stop();
      this.camera = null;
    }
    if (this.hands) {
      this.hands.close();
      this.hands = null;
    }
    this.isRunning = false;
  }

  _handleResults(results) {
    const w = this.videoEl.videoWidth || 320;
    const h = this.videoEl.videoHeight || 240;
    if (this.canvasEl.width !== w || this.canvasEl.height !== h) {
      this.canvasEl.width = w;
      this.canvasEl.height = h;
    }

    this.ctx.save();
    this.ctx.clearRect(0, 0, w, h);

    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
      const lm = results.multiHandLandmarks[0];

      if (window.drawConnectors && window.HAND_CONNECTIONS) {
        window.drawConnectors(this.ctx, lm, window.HAND_CONNECTIONS, {
          color: 'rgba(255, 213, 128, 0.85)',
          lineWidth: 2
        });
      }
      if (window.drawLandmarks) {
        window.drawLandmarks(this.ctx, lm, {
          color: '#fff6db',
          fillColor: '#ffae42',
          radius: 2.5,
          lineWidth: 1
        });
      }

      const palmX = 1 - lm[9].x;
      this.onHandMove?.(palmX, lm[9].y);

      // Real-time pointer (index fingertip mirrored) + pinch state with hysteresis
      const wrist = lm[0];
      const palmScale = Math.max(0.05, dist2D(wrist, lm[9]));
      const pinchDist = dist2D(lm[4], lm[8]);
      if (this.isPinching) {
        if (pinchDist > palmScale * 0.52) this.isPinching = false;
      } else {
        if (pinchDist < palmScale * 0.36) this.isPinching = true;
      }

      const pointerX = 1 - (lm[8].x * 0.7 + lm[4].x * 0.3);
      const pointerY = lm[8].y * 0.7 + lm[4].y * 0.3;
      this.onPointerUpdate?.({
        x: pointerX,
        y: pointerY,
        isPresent: true,
        isPinching: this.isPinching
      });

      const rawGesture = this._classifyGesture(lm);
      this._pushStability(rawGesture);
    } else {
      this.isPinching = false;
      this.onHandMove?.(0.5, 0.5);
      this.onPointerUpdate?.({ x: 0.5, y: 0.5, isPresent: false, isPinching: false });
      this._pushStability('NONE');
    }

    this.ctx.restore();
  }

  _classifyGesture(lm) {
    const wrist = lm[0];
    const palmScale = Math.max(0.05, dist2D(wrist, lm[9]));

    // 4 non-thumb fingers: [tip, pip, mcp]
    const fingerSpecs = [
      [8, 6, 5],   // Index
      [12, 10, 9], // Middle
      [16, 14, 13],// Ring
      [20, 18, 17] // Pinky
    ];

    const extended = fingerSpecs.map(([tip, pip, mcp]) => {
      const dTipWrist = dist2D(lm[tip], wrist);
      const dPipWrist = dist2D(lm[pip], wrist);
      const dMcpWrist = dist2D(lm[mcp], wrist);
      const dTipMcp = dist2D(lm[tip], lm[mcp]);
      return (
        dTipWrist > dPipWrist * 1.08 &&
        dTipWrist > dMcpWrist * 1.18 &&
        dTipMcp > palmScale * 0.42
      );
    });

    const [indexUp, middleUp, ringUp, pinkyUp] = extended;
    const nonThumbCount = extended.filter(Boolean).length;

    // Thumb extension: clearly away from pinky MCP & index MCP
    const thumbUp =
      dist2D(lm[4], lm[17]) > dist2D(lm[3], lm[17]) * 1.1 &&
      dist2D(lm[4], lm[5]) > palmScale * 0.52;

    const pinchDist = dist2D(lm[4], lm[8]);
    const otherThreeUp = (middleUp ? 1 : 0) + (ringUp ? 1 : 0) + (pinkyUp ? 1 : 0);

    // 1. OK gesture: thumb & index pinched + at least 2 of remaining 3 fingers extended
    if (pinchDist < palmScale * 0.42 && otherThreeUp >= 2) {
      return 'OK';
    }

    // 2. Open Palm: all 4 non-thumb fingers extended + thumb out (or wide spread)
    if (nonThumbCount === 4 && (thumbUp || dist2D(lm[4], lm[8]) > palmScale * 0.65)) {
      return 'OPEN';
    }

    // 3. Countdown 1 / 2 / 3 based on clearly raised non-thumb fingers
    // (Never let avgTipDist override an extended finger!)
    if (nonThumbCount === 1) {
      return 'COUNT_1';
    }
    if (nonThumbCount === 2) {
      return 'COUNT_2';
    }
    if (nonThumbCount === 3) {
      return 'COUNT_3';
    }

    // 4. Zero non-thumb fingers extended -> distinguish THUMBS_UP vs FIST
    if (nonThumbCount === 0) {
      const thumbPointingUp =
        thumbUp &&
        lm[4].y < lm[3].y - palmScale * 0.14 &&
        lm[4].y < lm[5].y - palmScale * 0.12;

      if (thumbPointingUp) {
        return 'THUMBS_UP';
      }
      return 'FIST';
    }

    return 'OTHER';
  }

  _pushStability(rawGesture) {
    if (rawGesture === this.candidateGesture) {
      this.candidateFrames++;
    } else {
      this.candidateGesture = rawGesture;
      this.candidateFrames = 1;
    }

    if (this.candidateFrames >= STABLE_FRAMES && this.stableGesture !== rawGesture) {
      this.stableGesture = rawGesture;
      this.onGesture?.(rawGesture);
    }
  }
}
