/* =========================================================================
 * audio-analyzer.js — 브라우저 로컬 오디오 특징 추출 (Web Audio + 순수 DSP)
 *  - 외부 서버/ML 없이 기기 안에서만 분석합니다.
 *  - 결과는 ethology.classifySound() 가 받는 features 형식입니다.
 * ========================================================================= */
import { classifySound } from './ethology.js';

const TARGET_SR = 16000;

/* 단순 박스 평균 다운샘플 */
export function downsample(input, inSr, outSr = TARGET_SR) {
  if (!input || !input.length) return new Float32Array(0);
  if (inSr <= outSr) return input instanceof Float32Array ? input : Float32Array.from(input);
  const ratio = inSr / outSr;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = start; j < end; j++) s += input[j];
    out[i] = s / Math.max(1, end - start);
  }
  return out;
}

/* radix-2 FFT (in-place) */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + len / 2] * curRe - im[i + j + len / 2] * curIm;
        const vIm = re[i + j + len / 2] * curIm + im[i + j + len / 2] * curRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe; im[i + j + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function rmsDbOf(arr, start, len) {
  let s = 0;
  for (let i = start; i < start + len; i++) s += arr[i] * arr[i];
  const rms = Math.sqrt(s / Math.max(1, len));
  return { rms, db: 20 * Math.log10(rms + 1e-9) };
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

/* 정규화 자기상관 (Hann 윈도) → lag별 값 */
function autocorrFrame(frame, maxLag) {
  const n = frame.length;
  const win = new Float32Array(n);
  for (let i = 0; i < n; i++) win[i] = frame[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  let energy = 0;
  for (let i = 0; i < n; i++) energy += win[i] * win[i];
  if (energy < 1e-10) return null;
  const corr = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    const lim = n - lag;
    for (let i = 0; i < lim; i++) s += win[i] * win[i + lag];
    // 겹치는 길이에 따른 보정
    corr[lag] = (s / energy) * (n / lim);
  }
  return corr;
}

/* 프레임 기본음 추정: 80~1200Hz */
function pitchOfFrame(frame, sr) {
  const minLag = Math.max(2, Math.floor(sr / 1200));
  const maxLag = Math.min(frame.length - 20, Math.floor(sr / 80));
  const corr = autocorrFrame(frame, maxLag);
  if (!corr) return null;
  let bestLag = -1, bestVal = 0;
  // 잡음의 단조 감소 자기상관을 배제하기 위해 '진짜 봉우리(양옆보다 큰 지점)'만 후보로 삼는다
  for (let lag = minLag + 1; lag <= maxLag - 1; lag++) {
    if (corr[lag] > corr[lag - 1] && corr[lag] >= corr[lag + 1] && corr[lag] > bestVal) { bestVal = corr[lag]; bestLag = lag; }
  }
  if (bestLag < 0 || bestVal < 0.3) return null;
  // 옥타브 오류 완화: 절반 lag 쪽에 비슷한 봉우리가 있으면 그쪽 채택
  for (let lag = Math.round(bestLag / 2); lag >= minLag; lag--) {
    if (corr[lag] >= bestVal * 0.88 && corr[lag] > corr[lag - 1] && corr[lag] > corr[lag + 1]) {
      bestLag = lag; bestVal = corr[lag]; break;
    }
  }
  // 포물선 보간
  let refined = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = corr[bestLag - 1], b = corr[bestLag], c = corr[bestLag + 1];
    const denom = (a - 2 * b + c);
    if (Math.abs(denom) > 1e-9) refined = bestLag + 0.5 * (a - c) / denom;
  }
  const freq = sr / refined;
  if (freq < 70 || freq > 1250) return null;
  return { freq, strength: Math.min(1, bestVal) };
}

function spectralCentroid(frame, sr) {
  const N = 1024;
  if (frame.length < N) return 0;
  let offset = Math.floor((frame.length - N) / 2);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    re[i] = frame[offset + i] * w;
  }
  fft(re, im);
  let num = 0, den = 0;
  const maxBin = Math.floor(N / 2);
  for (let k = 1; k < maxBin; k++) {
    const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    const f = k * sr / N;
    num += f * mag;
    den += mag;
  }
  return den > 0 ? num / den : 0;
}

/* 빠른(16~42Hz) 맥동 성분: 미세 진폭 포락선의 자기상관 봉우리 */
function fastModulation(env, sr) {
  const n = env.length;
  if (n < 40) return { rate: 0, depth: 0 };
  let mean = 0;
  for (let i = 0; i < n; i++) mean += env[i];
  mean /= n;
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) e[i] = env[i] - mean;
  const maxLag = 36;
  const corr = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < n - lag; i++) { s += e[i] * e[i + lag]; e1 += e[i] * e[i]; e2 += e[i + lag] * e[i + lag]; }
    corr[lag] = (e1 > 0 && e2 > 0) ? s / Math.sqrt(e1 * e2) : 0;
  }
  // 최소 주기(lag) 12, 최대 30 → 16.7~41.7Hz
  let bestLag = 0, bestProm = 0;
  for (let lag = 12; lag <= 30; lag++) {
    const side = Math.max(corr[Math.max(1, lag - 5)], corr[Math.min(maxLag, lag + 4)]);
    const prom = corr[lag] - side;
    if (prom > bestProm && corr[lag] > 0.1) { bestProm = prom; bestLag = lag; }
  }
  if (!bestLag || bestProm < 0.04) return { rate: 0, depth: 0 };
  return { rate: 1000 / (2 * bestLag), depth: Math.min(1, bestProm * 1.6 + Math.max(0, corr[bestLag] - 0.1) * 0.5) };
}

/* 음절 봉우리 개수 (대략): 50ms 이동평균으로 빠른 맥동을 지운 뒤 히스테리시스로 묶음 */
function countSyllables(env, hopSec) {
  const n = env.length;
  if (n < 3) return 1;
  const winN = Math.max(1, Math.round(0.05 / hopSec));
  const sm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let j = i - Math.floor(winN / 2); j <= i + Math.floor(winN / 2); j++) {
      if (j >= 0 && j < n) { s += env[j]; c++; }
    }
    sm[i] = s / Math.max(1, c);
  }
  let max = 0;
  for (let i = 0; i < n; i++) if (sm[i] > max) max = sm[i];
  if (max <= 0) return 1;
  const hi = max * 0.4, lo = max * 0.18;
  let count = 0, inPeak = false, peakStart = 0;
  let lastStart = -1e9;
  const minGap = Math.max(1, Math.round(0.07 / hopSec));
  for (let i = 0; i < n; i++) {
    if (!inPeak && sm[i] > hi) {
      inPeak = true; peakStart = i;
    } else if (inPeak && sm[i] < lo) {
      const len = i - peakStart;
      if (len >= 2 && peakStart - lastStart >= minGap) { count++; lastStart = peakStart; }
      inPeak = false;
    }
  }
  if (inPeak) {
    const len = n - peakStart;
    if (len >= 2 && peakStart - lastStart >= minGap) count++;
  }
  return Math.max(1, count);
}

/**
 * 메인 분석. Float32Array(모노) + sampleRate → features + 분류 결과
 * @returns {{ok:boolean, features?:object, subtype?:string, group?:string, ...}}
 */
export function analyzeSamples(mono, sampleRate) {
  if (!mono || !mono.length || !sampleRate) return { ok: false, reason: 'empty' };
  // 너무 길면 앞 20초만 사용 (분석 비용 제한)
  const maxIn = Math.min(mono.length, Math.floor(sampleRate * 20));
  const src = mono.length > maxIn ? mono.subarray(0, maxIn) : mono;
  const data = downsample(src, sampleRate, TARGET_SR);
  const sr = TARGET_SR;
  const frameLen = 400; // 25ms
  const hop = 160;      // 10ms
  const frameCount = Math.max(0, Math.floor((data.length - frameLen) / hop) + 1);
  if (frameCount < 2) return { ok: false, reason: 'too_short' };

  const frameDb = new Float32Array(frameCount);
  const frameZcr = new Float32Array(frameCount);
  for (let fi = 0; fi < frameCount; fi++) {
    const start = fi * hop;
    const { db } = rmsDbOf(data, start, frameLen);
    frameDb[fi] = db;
    let zc = 0;
    for (let i = start + 1; i < start + frameLen; i++) {
      if ((data[i] >= 0) !== (data[i - 1] >= 0)) zc++;
    }
    frameZcr[fi] = zc / (frameLen - 1);
  }

  const peakDb = Math.max(...frameDb);
  const floorDb = percentile(frameDb, 0.15);
  // 조용한 배경 기준선 + 8dB, 단 너무 높아지지 않게 peak-18dB 상한
  const gate = Math.max(peakDb - 34, Math.min(floorDb + 8, peakDb - 18), -58);
  if (peakDb < -58) return { ok: false, reason: 'too_quiet' };

  const voicedIdx = [];
  for (let fi = 0; fi < frameCount; fi++) if (frameDb[fi] > gate) voicedIdx.push(fi);
  if (voicedIdx.length < 2) return { ok: false, reason: 'no_voice' };

  const firstIdx = voicedIdx[0], lastIdx = voicedIdx[voicedIdx.length - 1];
  const duration = ((lastIdx - firstIdx) * hop + frameLen) / sr;
  const voicedDuration = voicedIdx.length * hop / sr;

  // RMS (보이스 구간 평균)
  let sq = 0, total = 0;
  for (const fi of voicedIdx) {
    const start = fi * hop;
    for (let i = start; i < start + frameLen; i++) { sq += data[i] * data[i]; total++; }
  }
  const rms = Math.sqrt(sq / Math.max(1, total));
  const rmsDb = 20 * Math.log10(rms + 1e-9);

  // ZCR 평균 (보이스 구간)
  let zcrSum = 0;
  for (const fi of voicedIdx) zcrSum += frameZcr[fi];
  const zcr = zcrSum / voicedIdx.length;

  // 피치: 보이스 프레임 중 최대 90개 샘플링
  const maxPitchFrames = 90;
  const stepP = Math.max(1, voicedIdx.length / maxPitchFrames);
  const pitches = [], strengths = [];
  for (let i = 0; i < voicedIdx.length; i += stepP) {
    const fi = voicedIdx[Math.floor(i)];
    const frame = data.subarray(fi * hop, fi * hop + frameLen);
    const p = pitchOfFrame(frame, sr);
    if (p) { pitches.push(p.freq); strengths.push(p.strength); }
  }
  pitches.sort((a, b) => a - b);
  let pitchMedian = pitches.length ? pitches[Math.floor(pitches.length / 2)] : 0;
  const harmonicity = strengths.length ? strengths.reduce((a, b) => a + b, 0) / strengths.length : 0;
  let pitchStdSemis = 0, pitchRangeSemis = 0, pitchUnstable = false;
  if (pitches.length >= 3) {
    const semis = pitches.map(p => 12 * Math.log2(p / pitchMedian));
    const mean = semis.reduce((a, b) => a + b, 0) / semis.length;
    pitchStdSemis = Math.sqrt(semis.reduce((a, b) => a + (b - mean) ** 2, 0) / semis.length);
    pitchRangeSemis = semis[semis.length - 1] - semis[0];
    // 음정이 너무 넓게 튀면(잡음성) 신뢰할 수 있는 음높이로 보지 않음
    if (pitchRangeSemis > 20 || pitchStdSemis > 9) { pitchUnstable = true; pitchMedian = 0; }
  }

  // 스펙트럼 중심: 보이스 프레임 중 최대 10개
  let centSum = 0, centN = 0;
  const stepC = Math.max(1, Math.floor(voicedIdx.length / 10));
  for (let i = 0; i < voicedIdx.length; i += stepC) {
    const fi = voicedIdx[i];
    // 1024 샘플 확보: 부족하면 앞으로 당김
    let start = fi * hop - (1024 - frameLen) / 2;
    start = Math.max(0, Math.min(data.length - 1024, start));
    if (start < 0) break;
    const frame = data.subarray(start, start + 1024);
    const c = spectralCentroid(frame, sr);
    if (c > 0) { centSum += c; centN++; }
  }
  const centroid = centN ? centSum / centN : 0;

  // 미세 포락선 (2ms hop, 8ms 프레임) → 빠른 맥동
  const fFrame = 128, fHop = 32;
  const regionStart = Math.max(0, firstIdx * hop - fFrame);
  const regionEnd = Math.min(data.length, lastIdx * hop + frameLen + fFrame);
  const fineEnv = [];
  for (let pos = regionStart; pos + fFrame <= regionEnd; pos += fHop) {
    let s = 0;
    for (let i = pos; i < pos + fFrame; i++) s += data[i] * data[i];
    fineEnv.push(Math.sqrt(s / fFrame));
  }
  const fine = fastModulation(fineEnv, sr);
  const modRate = fine.rate;
  const modDepth = fine.depth;

  // 굵은 포락선 (10ms hop) → 음절
  const coarseEnv = [];
  for (let fi = firstIdx; fi <= lastIdx; fi++) {
    coarseEnv.push(Math.pow(10, frameDb[fi] / 20));
  }
  const syllableCount = countSyllables(coarseEnv, hop / sr);
  const syllableRate = syllableCount / Math.max(0.1, duration);

  const features = {
    duration: round(duration, 3),
    voicedDuration: round(voicedDuration, 3),
    rmsDb: round(rmsDb, 1),
    pitchMedian: round(pitchMedian, 1),
    pitchStdSemis: round(pitchStdSemis, 2),
    pitchRangeSemis: round(pitchRangeSemis, 2),
    pitchUnstable,
    harmonicity: round(harmonicity, 3),
    zcr: round(zcr, 3),
    centroid: round(centroid, 0),
    modRate: round(modRate, 1),
    modDepth: round(modDepth, 3),
    lowPulseRate: round(modRate, 1),
    lowPulseDepth: round(modDepth, 3),
    syllableCount,
    syllableRate: round(syllableRate, 2),
  };

  const cls = classifySound(features);
  return { ok: true, features, ...cls, source: 'audio' };
}

function round(v, d) { const m = Math.pow(10, d); return Math.round(v * m) / m; }

/** ArrayBuffer → 모노 Float32Array (AudioContext.decodeAudioData) */
export async function decodeToMono(arrayBuffer) {
  const Ctx = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
  if (!Ctx) throw new Error('이 브라우저에서는 오디오 디코딩을 지원하지 않아요.');
  const ctx = new Ctx();
  let audioBuf;
  try {
    audioBuf = await ctx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    try { await ctx.close(); } catch (_) {}
  }
  const ch = audioBuf.numberOfChannels;
  const len = audioBuf.length;
  const out = new Float32Array(len);
  for (let c = 0; c < ch; c++) {
    const d = audioBuf.getChannelData(c);
    for (let i = 0; i < len; i++) out[i] += d[i] / ch;
  }
  return { samples: out, sampleRate: audioBuf.sampleRate, duration: audioBuf.duration };
}

/** Blob/File → 분석 결과 (실패 시 {ok:false, reason}) */
export async function analyzeBlob(blob) {
  try {
    const ab = await blob.arrayBuffer();
    const { samples, sampleRate } = await decodeToMono(ab);
    const res = analyzeSamples(samples, sampleRate);
    return res;
  } catch (err) {
    return { ok: false, reason: 'decode_error', message: String(err && err.message || err) };
  }
}

/** 실시간 관찰용: 최근 샘플 버퍼(모노, 원래 sampleRate) → 분석 */
export function analyzeRealtimeWindow(samples, sampleRate) {
  if (!samples || samples.length < sampleRate * 0.12) return { ok: false, reason: 'too_short' };
  return analyzeSamples(samples, sampleRate);
}

/** 파일에서 썸네일(JPEG dataURL) 추출: 비디오는 첫 프레임, 이미지는 축소본 */
export async function extractThumbnail(file, maxSize = 320) {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith('image/')) {
      const img = await loadImage(url);
      return drawToThumb(img, img.naturalWidth, img.naturalHeight, maxSize);
    }
    if (file.type.startsWith('video/')) {
      const video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.preload = 'auto';
      video.src = url;
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('video timeout')), 4000);
        video.onloadeddata = () => { clearTimeout(t); resolve(); };
        video.onerror = () => { clearTimeout(t); reject(new Error('video error')); };
      });
      try { video.currentTime = Math.min(0.2, (video.duration || 1) / 3); await new Promise(r => { video.onseeked = r; setTimeout(r, 800); }); } catch (_) {}
      return drawToThumb(video, video.videoWidth, video.videoHeight, maxSize);
    }
    return null;
  } catch (_) {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image error'));
    img.src = url;
  });
}

function drawToThumb(source, w, h, maxSize) {
  if (!w || !h) return null;
  const scale = Math.min(1, maxSize / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, cw, ch);
  return canvas.toDataURL('image/jpeg', 0.72);
}
