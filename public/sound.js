(function (root) {
  'use strict';

  let ctx = null;
  let muted = false;

  try {
    muted = localStorage.getItem('sachy_muted') === '1';
  } catch {
    muted = false;
  }

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, duration, type = 'triangle', gainVal = 0.14, delay = 0, endFreq = null) {
    if (muted) return;
    const ac = ensureContext();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playMove() {
    tone(240, 0.075, 'triangle', 0.18, 0, 110);
    tone(520, 0.03, 'sine', 0.06, 0, 260);
  }

  function playCapture() {
    tone(175, 0.11, 'sawtooth', 0.14, 0, 72);
    tone(360, 0.06, 'triangle', 0.1, 0.01, 140);
  }

  function playCastle() {
    playMove();
    tone(270, 0.07, 'triangle', 0.14, 0.09, 130);
  }

  function playCheck() {
    tone(660, 0.12, 'triangle', 0.14, 0, 580);
    tone(880, 0.18, 'sine', 0.1, 0.08, 720);
  }

  function playPromote() {
    tone(440, 0.1, 'triangle', 0.12, 0);
    tone(554.37, 0.1, 'triangle', 0.12, 0.07);
    tone(659.25, 0.18, 'triangle', 0.14, 0.14);
  }

  function playGameOver(win) {
    if (win) {
      tone(523.25, 0.16, 'triangle', 0.13, 0);
      tone(659.25, 0.16, 'triangle', 0.13, 0.12);
      tone(783.99, 0.28, 'triangle', 0.15, 0.24);
    } else {
      tone(392, 0.22, 'triangle', 0.12, 0);
      tone(329.63, 0.28, 'triangle', 0.12, 0.18);
    }
  }

  function playNotify() {
    tone(740, 0.08, 'sine', 0.08, 0);
  }

  function play(event) {
    switch (event) {
      case 'move': playMove(); break;
      case 'capture': playCapture(); break;
      case 'castle': playCastle(); break;
      case 'check': playCheck(); break;
      case 'promote': playPromote(); break;
      case 'win': playGameOver(true); break;
      case 'loss': playGameOver(false); break;
      case 'draw': playGameOver(false); break;
      case 'notify': playNotify(); break;
      default: break;
    }
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    muted = !muted;
    try {
      localStorage.setItem('sachy_muted', muted ? '1' : '0');
    } catch {}
    return muted;
  }

  root.ChessSound = { play, isMuted, toggleMute };
})(window);
