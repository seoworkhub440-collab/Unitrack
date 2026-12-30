import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Camera, CheckCircle2, RefreshCw, ShieldCheck, Users, User } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { AlertBanner } from '../components/AlertBanner';
import { apiRequest } from '../lib/api';
import {
  loadFaceModels,
  detectSingleFaceWithMetrics,
  detectMultipleFacesWithMetrics,
  describeCameraError,
  getChallengeInstruction,
  createLivenessTracker,
  updateLivenessTracker,
  type LivenessChallenge,
  type LivenessTrackerState,
} from '../lib/faceEngine';
import { formatTime12Hour, formatWindowStatusLabel } from '../lib/format';
import type { Department, LectureWindowStatus } from '../types';

interface VerifiedSessionInfo {
  valid: boolean;
  subjectCode: string;
  subjectName: string;
  department: string;
  semester: number;
  room: string | null;
  startTime: string;
  endTime: string;
  earlyCheckinMinutes: number;
  graceMinutes: number;
  windowStatus: LectureWindowStatus;
  serverTimeKarachi: string;
  challenge: LivenessChallenge;
}

interface MultiFaceTrack {
  tempId: string;
  cx: number;
  cy: number;
  tracker: LivenessTrackerState;
  lastResult?: {
    matched: boolean;
    status: 'Present' | 'Late' | 'Already Marked' | 'Needs Liveness' | 'Unknown';
    maskedReg?: string;
  };
  sentMarked?: boolean;
  lastEvaluatedAt: number;
}

const CHALLENGE_LIST: LivenessChallenge[] = ['blink', 'turn_left', 'turn_right'];

export function AttendancePage() {
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [department, setDepartment] = useState<Department>('Data Science');
  const [semester, setSemester] = useState<number>(1);
  const [subjectName, setSubjectName] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [name, setName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');

  const [sessionInfo, setSessionInfo] = useState<VerifiedSessionInfo | null>(null);
  const [checkingSession, setCheckingSession] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Single-face liveness state
  const [livenessHint, setLivenessHint] = useState('Position your face clearly inside the frame.');
  const [livenessPassed, setLivenessPassed] = useState(false);
  const [capturedDescriptor, setCapturedDescriptor] = useState<number[] | null>(null);
  const [faceDetected, setFaceDetected] = useState(false);

  // Multi-face summary counters (no names or rosters exposed!)
  const [multiStats, setMultiStats] = useState({ detected: 0, verified: 0, unknown: 0, pending: 0 });
  const [multiLog, setMultiLog] = useState<Array<{ key: string; label: string; status: string; time: string }>>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const trackerRef = useRef<LivenessTrackerState | null>(null);
  const tracksRef = useRef<MultiFaceTrack[]>([]);
  const multiBusyRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setFaceDetected(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    setSessionInfo(null);
    stopCamera();
  }, [department, semester, stopCamera]);

  function handleModeSwitch(nextMode: 'single' | 'multi') {
    stopCamera();
    setMode(nextMode);
    setError('');
    setSuccessMessage('');
    setLivenessPassed(false);
    setCapturedDescriptor(null);
    tracksRef.current = [];
    setMultiStats({ detected: 0, verified: 0, unknown: 0, pending: 0 });
    setMultiLog([]);
  }

  async function verifySession(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    setLivenessPassed(false);
    setCapturedDescriptor(null);
    stopCamera();

    if (!subjectCode.trim() || !subjectName.trim()) {
      setError('Please enter both the subject/course code and subject name before verifying the session.');
      return;
    }

    setCheckingSession(true);
    try {
      const info = await apiRequest<VerifiedSessionInfo>('/api/public/attendance/session', {
        method: 'POST',
        body: JSON.stringify({
          department,
          semester,
          subjectCode: subjectCode.trim().toUpperCase(),
          subjectName: subjectName.trim(),
        }),
      });
      setSessionInfo(info);
      trackerRef.current = createLivenessTracker(info.challenge);
      setLivenessHint(getChallengeInstruction(info.challenge));
    } catch (err) {
      setSessionInfo(null);
      setError(err instanceof Error ? err.message : 'Could not verify attendance session.');
    } finally {
      setCheckingSession(false);
    }
  }

  const submitSingleAttendance = useCallback(
    async (descriptor: number[], challenge: LivenessChallenge) => {
      setSubmitting(true);
      setError('');
      try {
        const res = await apiRequest<{
          recorded: boolean;
          status: string;
          serverTimeKarachi: string;
          message: string;
        }>('/api/public/attendance/mark', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            registrationNumber: registrationNumber.trim(),
            department,
            semester,
            subjectCode: subjectCode.trim().toUpperCase(),
            subjectName: subjectName.trim(),
            liveDescriptor: descriptor,
            livenessChallenge: challenge,
            livenessVerified: true,
          }),
        });
        setSuccessMessage(`${res.message} Recorded at ${res.serverTimeKarachi}.`);
        stopCamera();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Face verification did not succeed.');
        // Reset liveness so student can retry cleanly
        if (sessionInfo) {
          trackerRef.current = createLivenessTracker(sessionInfo.challenge);
          setLivenessPassed(false);
          setCapturedDescriptor(null);
          setLivenessHint(getChallengeInstruction(sessionInfo.challenge));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [name, registrationNumber, department, semester, subjectCode, subjectName, sessionInfo, stopCamera]
  );

  async function startCamera() {
    if (!sessionInfo) return;
    if (sessionInfo.windowStatus === 'not_open') {
      setError('Attendance is not open yet for this lecture.');
      return;
    }
    if (sessionInfo.windowStatus === 'closed' || sessionInfo.windowStatus === 'not_scheduled') {
      setError('Attendance for this lecture is currently closed.');
      return;
    }
    if (mode === 'single' && (!name.trim() || !registrationNumber.trim())) {
      setError('Enter your full name and registration number before starting the camera.');
      return;
    }

    setError('');
    setSuccessMessage('');
    setLivenessPassed(false);
    setCapturedDescriptor(null);
    tracksRef.current = [];
    setModelsLoading(true);

    try {
      await loadFaceModels();
    } catch (err) {
      setModelsLoading(false);
      setError(err instanceof Error ? err.message : 'Failed to load face detection models.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setModelsLoading(false);
      setError('Camera access is not supported in this browser. Use a modern HTTPS browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setModelsLoading(false);

      if (mode === 'single') {
        trackerRef.current = createLivenessTracker(sessionInfo.challenge);
        setLivenessHint(getChallengeInstruction(sessionInfo.challenge));
        runSingleLoop(sessionInfo.challenge);
      } else {
        runMultiLoop();
      }
    } catch (err) {
      setModelsLoading(false);
      setError(describeCameraError(err));
    }
  }

  function runSingleLoop(challenge: LivenessChallenge) {
    const tick = async () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || !streamRef.current) return;

      if (video.readyState >= 2) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (canvas.width !== vw || canvas.height !== vh) {
          canvas.width = vw;
          canvas.height = vh;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, vw, vh);
          try {
            const sample = await detectSingleFaceWithMetrics(video);
            if (!sample) {
              setFaceDetected(false);
              setLivenessHint('No face detected. Face the camera in steady lighting.');
            } else {
              setFaceDetected(true);
              const tracker = trackerRef.current ?? createLivenessTracker(challenge);
              const nextTracker = updateLivenessTracker(tracker, sample);
              trackerRef.current = nextTracker;

              const boxColor = nextTracker.passed ? '#15803D' : '#0F766E';
              ctx.strokeStyle = boxColor;
              ctx.lineWidth = 3;
              ctx.strokeRect(sample.box.x, sample.box.y, sample.box.width, sample.box.height);

              ctx.fillStyle = boxColor;
              const label = nextTracker.passed
                ? 'Liveness verified'
                : getChallengeInstruction(challenge);
              ctx.font = '600 14px Inter, sans-serif';
              const textW = ctx.measureText(label).width + 16;
              ctx.fillRect(sample.box.x, Math.max(0, sample.box.y - 26), textW, 24);
              ctx.fillStyle = '#FFFFFF';
              ctx.fillText(label, sample.box.x + 8, Math.max(16, sample.box.y - 9));

              if (nextTracker.passed) {
                setLivenessPassed(true);
                setCapturedDescriptor(sample.descriptor);
                setLivenessHint('Liveness confirmed. Verifying face against enrollment...');
                await submitSingleAttendance(sample.descriptor, challenge);
                return;
              } else if (!nextTracker.sawBaseline) {
                setLivenessHint(`Look straight ahead first, then: ${getChallengeInstruction(challenge).toLowerCase()}.`);
              } else {
                setLivenessHint(`Ready — ${getChallengeInstruction(challenge)}.`);
              }
            }
          } catch {
            // Skip single frame error gracefully
          }
        }
      }

      if (streamRef.current) {
        loopTimerRef.current = window.setTimeout(tick, 180);
      }
    };
    tick();
  }

  function runMultiLoop() {
    const tick = async () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || !streamRef.current) return;

      if (video.readyState >= 2) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (canvas.width !== vw || canvas.height !== vh) {
          canvas.width = vw;
          canvas.height = vh;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, vw, vh);
          try {
            const faces = await detectMultipleFacesWithMetrics(video);
            const nowMs = Date.now();
            const currentTracks = tracksRef.current;
            const matchedTrackIds = new Set<string>();
            const toEvaluate: Array<{ track: MultiFaceTrack; descriptor: number[] }> = [];

            let verifiedCount = 0;
            let unknownCount = 0;
            let pendingCount = 0;

            for (const face of faces) {
              const cx = face.box.x + face.box.width / 2;
              const cy = face.box.y + face.box.height / 2;

              // Nearest-centroid track association
              let bestTrack: MultiFaceTrack | null = null;
              let bestDist = 110;
              for (const tr of currentTracks) {
                if (matchedTrackIds.has(tr.tempId)) continue;
                const d = Math.hypot(tr.cx - cx, tr.cy - cy);
                if (d < bestDist) {
                  bestDist = d;
                  bestTrack = tr;
                }
              }

              if (!bestTrack) {
                const randChallenge = CHALLENGE_LIST[Math.floor(Math.random() * CHALLENGE_LIST.length)];
                bestTrack = {
                  tempId: `f-${Math.random().toString(36).slice(2, 9)}`,
                  cx,
                  cy,
                  tracker: createLivenessTracker(randChallenge),
                  lastEvaluatedAt: 0,
                };
                currentTracks.push(bestTrack);
              }

              matchedTrackIds.add(bestTrack.tempId);
              bestTrack.cx = cx;
              bestTrack.cy = cy;
              bestTrack.tracker = updateLivenessTracker(bestTrack.tracker, face);

              const status = bestTrack.lastResult?.status;
              let boxColor = '#0F766E';
              let label = bestTrack.tracker.passed
                ? 'Verifying...'
                : getChallengeInstruction(bestTrack.tracker.challenge);

              if (status === 'Unknown') {
                boxColor = '#DC2626'; // Red box for unknown faces
                label = 'Unknown face';
                unknownCount++;
              } else if (status === 'Present' || status === 'Already Marked') {
                boxColor = '#15803D';
                label = `${bestTrack.lastResult?.maskedReg ?? 'Verified'} · ${status}`;
                verifiedCount++;
              } else if (status === 'Late') {
                boxColor = '#B45309';
                label = `${bestTrack.lastResult?.maskedReg ?? 'Verified'} · Late`;
                verifiedCount++;
              } else if (status === 'Needs Liveness') {
                boxColor = '#B45309';
                label = getChallengeInstruction(bestTrack.tracker.challenge);
                pendingCount++;
              } else {
                pendingCount++;
              }

              ctx.strokeStyle = boxColor;
              ctx.lineWidth = 3;
              ctx.strokeRect(face.box.x, face.box.y, face.box.width, face.box.height);

              ctx.font = '600 13px Inter, sans-serif';
              const textW = Math.min(vw - face.box.x, ctx.measureText(label).width + 14);
              ctx.fillStyle = boxColor;
              ctx.fillRect(face.box.x, Math.max(0, face.box.y - 24), textW, 22);
              ctx.fillStyle = '#FFFFFF';
              ctx.fillText(label, face.box.x + 7, Math.max(15, face.box.y - 8));

              const shouldEval =
                !bestTrack.sentMarked &&
                nowMs - bestTrack.lastEvaluatedAt > (bestTrack.tracker.passed ? 1200 : 2500);
              if (shouldEval) {
                toEvaluate.push({ track: bestTrack, descriptor: face.descriptor });
              }
            }

            // Prune stale tracks older than 8 seconds
            tracksRef.current = currentTracks.filter(
              (tr) => matchedTrackIds.has(tr.tempId) || nowMs - tr.lastEvaluatedAt < 8000
            );

            setMultiStats({
              detected: faces.length,
              verified: verifiedCount,
              unknown: unknownCount,
              pending: pendingCount,
            });

            if (toEvaluate.length > 0 && !multiBusyRef.current) {
              multiBusyRef.current = true;
              toEvaluate.forEach((item) => {
                item.track.lastEvaluatedAt = nowMs;
              });
              apiRequest<{
                results: Array<{
                  tempId: string;
                  matched: boolean;
                  status: 'Present' | 'Late' | 'Already Marked' | 'Needs Liveness' | 'Unknown';
                  maskedReg?: string;
                }>;
                serverTimeKarachi: string;
              }>('/api/public/attendance/multi-mark', {
                method: 'POST',
                body: JSON.stringify({
                  department,
                  semester,
                  subjectCode: subjectCode.trim().toUpperCase(),
                  subjectName: subjectName.trim(),
                  faces: toEvaluate.map((item) => ({
                    tempId: item.track.tempId,
                    descriptor: item.descriptor,
                    livenessChallenge: item.track.tracker.challenge,
                    livenessPassed: item.track.tracker.passed,
                  })),
                }),
              })
                .then((res) => {
                  const newEntries: Array<{ key: string; label: string; status: string; time: string }> = [];
                  for (const r of res.results) {
                    const tr = tracksRef.current.find((t) => t.tempId === r.tempId);
                    if (!tr) continue;
                    tr.lastResult = { matched: r.matched, status: r.status, maskedReg: r.maskedReg };
                    if (r.status === 'Present' || r.status === 'Late' || r.status === 'Already Marked') {
                      if (!tr.sentMarked) {
                        tr.sentMarked = true;
                        newEntries.push({
                          key: `${r.tempId}-${Date.now()}`,
                          label: r.maskedReg || 'Student',
                          status: r.status,
                          time: res.serverTimeKarachi.split(' ')[1] || '',
                        });
                      }
                    }
                  }
                  if (newEntries.length > 0) {
                    setMultiLog((prev) => [...newEntries, ...prev].slice(0, 12));
                  }
                })
                .catch(() => {})
                .finally(() => {
                  multiBusyRef.current = false;
                });
            }
          } catch {
            // Skip frame error
          }
        }
      }

      if (streamRef.current) {
        loopTimerRef.current = window.setTimeout(tick, 220);
      }
    };
    tick();
  }

  const windowMeta = formatWindowStatusLabel(sessionInfo?.windowStatus);
  const canStartCamera =
    sessionInfo &&
    (sessionInfo.windowStatus === 'present' || sessionInfo.windowStatus === 'late');

  return (
    <PublicLayout>
      <div className="max-w-6xl mx-auto px-6 py-10 sm:py-14 space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-200 pb-6">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-3xl font-bold tracking-tight text-[#0B1F3A]">
              Live Face Attendance
            </h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              Enter your lecture details and verify your identity using the camera. Attendance is saved only after live biometric matching and randomized liveness verification. No records or other students’ details are shown on this page.
            </p>
          </div>

          <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg shrink-0 self-start md:self-auto">
            <button
              type="button"
              onClick={() => handleModeSwitch('single')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'single' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-[#475569] hover:text-[#0B1F3A]'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Single Student
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('multi')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'multi' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-[#475569] hover:text-[#0B1F3A]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Multi-Face Mode
            </button>
          </div>
        </div>

        {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
        {successMessage && (
          <AlertBanner
            tone="success"
            title="Attendance Confirmed"
            message={successMessage}
            onDismiss={() => setSuccessMessage('')}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Form Column */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <form onSubmit={verifySession} className="space-y-4">
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                1. Lecture Details
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="att-dept" className="block text-xs font-medium text-[#475569]">
                    Department
                  </label>
                  <select
                    id="att-dept"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value as Department)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
                  >
                    <option value="Data Science">Data Science</option>
                    <option value="Artificial Intelligence">Artificial Intelligence</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="att-sem" className="block text-xs font-medium text-[#475569]">
                    Semester
                  </label>
                  <select
                    id="att-sem"
                    value={semester}
                    onChange={(e) => setSemester(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                      <option key={s} value={s}>
                        Semester {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="att-subject-code" className="block text-xs font-medium text-[#475569]">
                  Subject / Course Code
                </label>
                <input
                  id="att-subject-code"
                  type="text"
                  required
                  maxLength={24}
                  value={subjectCode}
                  onChange={(e) => {
                    setSubjectCode(e.target.value.toUpperCase());
                    setSessionInfo(null);
                    stopCamera();
                  }}
                  placeholder="e.g. GE-309"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg text-[#0B1F3A]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="att-subject-name" className="block text-xs font-medium text-[#475569]">
                  Subject Name
                </label>
                <input
                  id="att-subject-name"
                  type="text"
                  required
                  maxLength={160}
                  value={subjectName}
                  onChange={(e) => {
                    setSubjectName(e.target.value);
                    setSessionInfo(null);
                    stopCamera();
                  }}
                  placeholder="Enter subject name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-[#0B1F3A]"
                />
              </div>

              <button
                type="submit"
                disabled={checkingSession || !subjectCode.trim() || !subjectName.trim()}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-50 transition-colors"
              >
                {checkingSession ? 'Checking Lecture Window...' : 'Check Lecture Status'}
              </button>
            </form>

            {sessionInfo && (
              <div className="pt-5 border-t border-slate-200 space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0B1F3A]">{sessionInfo.subjectName}</span>
                  <span className={`font-semibold text-xs whitespace-nowrap ${windowMeta.colorClass}`}>
                    {windowMeta.label}
                  </span>
                </div>
                <p className="text-xs text-[#475569] tabular-nums">
                  {sessionInfo.subjectCode} · {formatTime12Hour(sessionInfo.startTime)} – {formatTime12Hour(sessionInfo.endTime)}
                  {sessionInfo.room ? ` · Room ${sessionInfo.room}` : ''}
                </p>
                <p className="text-xs text-[#475569] tabular-nums">
                  Server time: {sessionInfo.serverTimeKarachi}
                </p>
              </div>
            )}

            {mode === 'single' && (
              <div className="pt-5 border-t border-slate-200 space-y-4">
                <h2 className="text-base font-semibold text-[#0B1F3A]">
                  2. Student Identity
                </h2>
                <div className="space-y-1.5">
                  <label htmlFor="att-name" className="block text-xs font-medium text-[#475569]">
                    Student Name
                  </label>
                  <input
                    id="att-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-[#0B1F3A]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="att-reg" className="block text-xs font-medium text-[#475569]">
                    Registration Number
                  </label>
                  <input
                    id="att-reg"
                    type="text"
                    required
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. 2026-UAM-5601"
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg text-[#0B1F3A]"
                  />
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">
                  Entering your name alone never marks attendance. Live face match and liveness verification are mandatory.
                </p>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 text-xs text-[#475569] flex items-center justify-between">
              <span>Absent due to valid reason?</span>
              <Link to="/leave" className="text-[#0F766E] font-medium hover:underline">
                Request Leave
              </Link>
            </div>
          </div>

          {/* Camera & Liveness Column */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0B1F3A]">
                  {mode === 'single' ? '3. Live Face & Liveness Check' : 'Multi-Face Classroom Scanner'}
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  {mode === 'single'
                    ? sessionInfo
                      ? livenessHint
                      : 'Check your lecture details first to unlock the camera.'
                    : 'Each face receives its own liveness prompt. Unknown faces show a red box.'}
                </p>
              </div>

              {!cameraActive ? (
                <button
                  type="button"
                  disabled={!canStartCamera || modelsLoading || submitting}
                  onClick={startCamera}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Camera className="w-4 h-4" />
                  {modelsLoading ? 'Loading models...' : 'Start Camera'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-4 h-4" />
                  Stop Camera
                </button>
              )}
            </div>

            <div className="relative aspect-[4/3] w-full rounded-lg overflow-hidden bg-[#0B1F3A] border border-slate-200">
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full h-full object-cover"
              />
              <canvas
                ref={canvasRef}
                className="absolute inset-0 w-full h-full object-cover pointer-events-none"
              />
              {!cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-200 space-y-2">
                  <ShieldCheck className="w-10 h-10 text-[#CCFBF1]" />
                  <p className="text-sm font-medium">
                    {modelsLoading
                      ? 'Preparing on-device face verification models...'
                      : 'Camera is currently off'}
                  </p>
                  <p className="text-xs text-slate-300 max-w-sm">
                    Video frames stay in your browser. Only numeric descriptors are transmitted securely to verify identity.
                  </p>
                </div>
              )}
            </div>

            {mode === 'single' && sessionInfo && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200 text-xs">
                <div>
                  <p className="text-[#475569]">Active challenge</p>
                  <p className="font-semibold text-[#0B1F3A] mt-0.5">
                    {getChallengeInstruction(sessionInfo.challenge)}
                  </p>
                </div>
                <div>
                  <p className="text-[#475569]">Face lock</p>
                  <p className={`font-semibold mt-0.5 ${faceDetected ? 'text-[#15803D]' : 'text-[#475569]'}`}>
                    {faceDetected ? 'Detected' : 'Waiting'}
                  </p>
                </div>
                <div>
                  <p className="text-[#475569]">Liveness status</p>
                  <p className={`font-semibold mt-0.5 ${livenessPassed ? 'text-[#15803D]' : 'text-[#B45309]'}`}>
                    {submitting
                      ? 'Verifying...'
                      : livenessPassed && capturedDescriptor
                        ? 'Passed'
                        : 'Pending'}
                  </p>
                </div>
              </div>
            )}

            {mode === 'multi' && (
              <div className="space-y-4 pt-2 border-t border-slate-200">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs tabular-nums">
                  <div>
                    <p className="text-[#475569]">Faces in view</p>
                    <p className="text-lg font-bold text-[#0B1F3A]">{multiStats.detected}</p>
                  </div>
                  <div>
                    <p className="text-[#475569]">Verified this view</p>
                    <p className="text-lg font-bold text-[#15803D]">{multiStats.verified}</p>
                  </div>
                  <div>
                    <p className="text-[#475569]">Awaiting liveness</p>
                    <p className="text-lg font-bold text-[#B45309]">{multiStats.pending}</p>
                  </div>
                  <div>
                    <p className="text-[#475569]">Unknown (red box)</p>
                    <p className="text-lg font-bold text-[#B91C1C]">{multiStats.unknown}</p>
                  </div>
                </div>

                {multiLog.length > 0 && (
                  <div className="divide-y divide-slate-100 border-t border-slate-200 text-xs">
                    {multiLog.map((entry) => (
                      <div key={entry.key} className="py-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[#0B1F3A] font-mono">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" />
                          {entry.label}
                        </span>
                        <span className="text-[#475569] tabular-nums">
                          {entry.status} · {entry.time}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
