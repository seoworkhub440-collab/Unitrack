import * as faceapi from '@vladmandic/face-api';

export type LivenessChallenge = 'blink' | 'turn_left' | 'turn_right';

export interface DetectedFaceSample {
  box: { x: number; y: number; width: number; height: number };
  descriptor: number[];
  ear: number;
  yawRatio: number;
}

let modelsPromise: Promise<void> | null = null;
let modelsReady = false;

export function areFaceModelsLoaded(): boolean {
  return modelsReady;
}

export async function loadFaceModels(): Promise<void> {
  if (modelsReady) return;
  if (modelsPromise) return modelsPromise;

  modelsPromise = (async () => {
    const modelUrl = '/models';
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(modelUrl),
      faceapi.nets.faceLandmark68Net.loadFromUri(modelUrl),
      faceapi.nets.faceRecognitionNet.loadFromUri(modelUrl),
    ]);
    modelsReady = true;
  })().catch((err) => {
    modelsPromise = null;
    throw new Error(
      `Failed to load face recognition models from /models. ${err instanceof Error ? err.message : ''}`.trim()
    );
  });

  return modelsPromise;
}

function pointDist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Eye Aspect Ratio (EAR) from 6-point eye landmark cluster.
 * Drops sharply during a real human blink.
 */
export function computeEyeAspectRatio(eye: Array<{ x: number; y: number }>): number {
  if (eye.length < 6) return 0.3;
  const v1 = pointDist(eye[1], eye[5]);
  const v2 = pointDist(eye[2], eye[4]);
  const h = pointDist(eye[0], eye[3]);
  if (h <= 0) return 0.3;
  return (v1 + v2) / (2.0 * h);
}

/**
 * Horizontal nose-position ratio between jaw corners.
 * Centered ~0.50; turning head left/right shifts significantly below 0.36 or above 0.64.
 * Note: Because webcam feeds are typically mirrored on-screen, thresholds handle natural user motion.
 */
export function computeYawRatio(
  noseTip: { x: number; y: number },
  jawLeft: { x: number; y: number },
  jawRight: { x: number; y: number }
): number {
  const width = jawRight.x - jawLeft.x;
  if (Math.abs(width) < 1) return 0.5;
  return (noseTip.x - jawLeft.x) / width;
}

export function getChallengeInstruction(challenge: LivenessChallenge): string {
  if (challenge === 'blink') return 'Blink both eyes clearly once';
  if (challenge === 'turn_left') return 'Turn your head gently to your left';
  return 'Turn your head gently to your right';
}

export async function detectSingleFaceWithMetrics(
  video: HTMLVideoElement
): Promise<DetectedFaceSample | null> {
  if (!modelsReady) {
    await loadFaceModels();
  }
  const result = await faceapi
    .detectSingleFace(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 })
    )
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!result) return null;

  const landmarks = result.landmarks;
  const leftEar = computeEyeAspectRatio(landmarks.getLeftEye());
  const rightEar = computeEyeAspectRatio(landmarks.getRightEye());
  const ear = (leftEar + rightEar) / 2;

  const nose = landmarks.getNose();
  const jaw = landmarks.getJawOutline();
  const noseTip = nose[3] || nose[0];
  const yawRatio = computeYawRatio(noseTip, jaw[0], jaw[16]);

  const box = result.detection.box;
  return {
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    descriptor: Array.from(result.descriptor),
    ear,
    yawRatio,
  };
}

export async function detectMultipleFacesWithMetrics(
  video: HTMLVideoElement
): Promise<DetectedFaceSample[]> {
  if (!modelsReady) {
    await loadFaceModels();
  }
  const results = await faceapi
    .detectAllFaces(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })
    )
    .withFaceLandmarks()
    .withFaceDescriptors();

  return results.map((result) => {
    const landmarks = result.landmarks;
    const leftEar = computeEyeAspectRatio(landmarks.getLeftEye());
    const rightEar = computeEyeAspectRatio(landmarks.getRightEye());
    const ear = (leftEar + rightEar) / 2;

    const nose = landmarks.getNose();
    const jaw = landmarks.getJawOutline();
    const noseTip = nose[3] || nose[0];
    const yawRatio = computeYawRatio(noseTip, jaw[0], jaw[16]);

    const box = result.detection.box;
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      descriptor: Array.from(result.descriptor),
      ear,
      yawRatio,
    };
  });
}

export function describeCameraError(err: unknown): string {
  const domErr = err as { name?: string; message?: string };
  switch (domErr?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Camera permission was denied. Allow camera access in your browser site settings and reload the page.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was detected on this device. Connect a webcam and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your camera is currently in use by another application. Close other video apps and retry.';
    case 'OverconstrainedError':
      return 'The camera does not support the requested video resolution. Try a different camera device.';
    case 'SecurityError':
      return 'Camera access requires a secure HTTPS connection (or localhost).';
    default:
      return domErr?.message || 'Unable to start camera stream. Please check device permissions and try again.';
  }
}

export interface LivenessTrackerState {
  challenge: LivenessChallenge;
  sawBaseline: boolean;
  sawAction: boolean;
  passed: boolean;
}

export function createLivenessTracker(challenge: LivenessChallenge): LivenessTrackerState {
  return {
    challenge,
    sawBaseline: false,
    sawAction: false,
    passed: false,
  };
}

/**
 * Evaluates a live frame against the active liveness challenge.
 * Returns updated state (mirrored camera perspective handled cleanly).
 */
export function updateLivenessTracker(
  state: LivenessTrackerState,
  sample: DetectedFaceSample
): LivenessTrackerState {
  if (state.passed) return state;

  const next = { ...state };
  if (state.challenge === 'blink') {
    if (sample.ear > 0.255) {
      next.sawBaseline = true;
    }
    if (next.sawBaseline && sample.ear < 0.205) {
      next.sawAction = true;
    }
    if (next.sawBaseline && next.sawAction && sample.ear > 0.245) {
      next.passed = true;
    }
  } else if (state.challenge === 'turn_left') {
    // In unmirrored video coordinates, turning user's physical left increases yawRatio > 0.62
    if (sample.yawRatio >= 0.42 && sample.yawRatio <= 0.58) {
      next.sawBaseline = true;
    }
    if (next.sawBaseline && sample.yawRatio > 0.61) {
      next.sawAction = true;
      next.passed = true;
    }
  } else if (state.challenge === 'turn_right') {
    // In unmirrored video coordinates, turning user's physical right decreases yawRatio < 0.38
    if (sample.yawRatio >= 0.42 && sample.yawRatio <= 0.58) {
      next.sawBaseline = true;
    }
    if (next.sawBaseline && sample.yawRatio < 0.39) {
      next.sawAction = true;
      next.passed = true;
    }
  }

  return next;
}
