import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Camera, ShieldCheck } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { AlertBanner } from '../components/AlertBanner';
import { apiRequest } from '../lib/api';
import {
  loadFaceModels,
  detectSingleFaceWithMetrics,
  describeCameraError,
  getChallengeInstruction,
  createLivenessTracker,
  updateLivenessTracker,
  type LivenessChallenge,
  type LivenessTrackerState,
} from '../lib/faceEngine';
import type { Department } from '../types';

const CHALLENGES: LivenessChallenge[] = ['blink', 'turn_left', 'turn_right'];

export function LeavePage() {
  const [name, setName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [department, setDepartment] = useState<Department>('Data Science');
  const [semester, setSemester] = useState(1);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');

  const [challenge, setChallenge] = useState<LivenessChallenge>(() => CHALLENGES[Math.floor(Math.random() * CHALLENGES.length)]);
  const [cameraActive, setCameraActive] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [livenessPassed, setLivenessPassed] = useState(false);
  const [capturedDescriptor, setCapturedDescriptor] = useState<number[] | null>(null);
  const [hint, setHint] = useState('Complete face verification to unlock leave submission.');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const trackerRef = useRef<LivenessTrackerState>(createLivenessTracker(challenge));

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  async function startVerification() {
    setError('');
    setSuccess('');
    const nextChallenge = CHALLENGES[Math.floor(Math.random() * CHALLENGES.length)];
    setChallenge(nextChallenge);
    trackerRef.current = createLivenessTracker(nextChallenge);
    setLivenessPassed(false);
    setCapturedDescriptor(null);
    setModelsLoading(true);

    try {
      await loadFaceModels();
    } catch (err) {
      setModelsLoading(false);
      setError(err instanceof Error ? err.message : 'Unable to load face verification models.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setModelsLoading(false);
      setError('Camera access is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setModelsLoading(false);
      setHint(getChallengeInstruction(nextChallenge));

      const tick = async () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || !streamRef.current) return;

        if (video.readyState >= 2) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            try {
              const sample = await detectSingleFaceWithMetrics(video);
              if (!sample) {
                setHint('No face detected. Position your face inside the camera view.');
              } else {
                const updated = updateLivenessTracker(trackerRef.current, sample);
                trackerRef.current = updated;
                ctx.strokeStyle = updated.passed ? '#15803D' : '#0F766E';
                ctx.lineWidth = 3;
                ctx.strokeRect(sample.box.x, sample.box.y, sample.box.width, sample.box.height);

                if (updated.passed) {
                  setLivenessPassed(true);
                  setCapturedDescriptor(sample.descriptor);
                  setHint('Face and liveness captured. Submit your leave request now.');
                  stopCamera();
                  return;
                } else {
                  setHint(getChallengeInstruction(nextChallenge));
                }
              }
            } catch {
              // ignore transient frame error
            }
          }
        }
        if (streamRef.current) {
          timerRef.current = window.setTimeout(tick, 180);
        }
      };
      tick();
    } catch (err) {
      setModelsLoading(false);
      setError(describeCameraError(err));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!capturedDescriptor || !livenessPassed) {
      setError('Complete live face verification before submitting your leave request.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiRequest<{ message: string }>('/api/public/leave/submit', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          registrationNumber: registrationNumber.trim(),
          department,
          semester,
          startDate,
          endDate,
          reason: reason.trim(),
          liveDescriptor: capturedDescriptor,
          livenessChallenge: challenge,
          livenessVerified: true,
        }),
      });
      setSuccess(res.message);
      setStartDate('');
      setEndDate('');
      setReason('');
      setCapturedDescriptor(null);
      setLivenessPassed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit leave request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PublicLayout>
      <div className="max-w-5xl mx-auto px-6 py-12 space-y-8">
        <div className="space-y-2 border-b border-slate-200 pb-6">
          <h1 className="text-3xl font-bold tracking-tight text-[#0B1F3A]">
            Student Leave Request
          </h1>
          <p className="text-sm text-[#475569] max-w-2xl leading-relaxed">
            Submit leave dates and supporting reason after verifying your identity with a live facial check. Approved leave is excluded from attendance percentage calculations.
          </p>
        </div>

        {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
        {success && <AlertBanner tone="success" title="Leave Request Submitted" message={success} />}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form onSubmit={handleSubmit} className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#0B1F3A]">Leave Details</h2>

            <div className="space-y-1.5">
              <label htmlFor="lv-name" className="block text-xs font-medium text-[#475569]">
                Full enrolled name
              </label>
              <input
                id="lv-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-[#0B1F3A]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="lv-reg" className="block text-xs font-medium text-[#475569]">
                Registration number
              </label>
              <input
                id="lv-reg"
                type="text"
                required
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
                placeholder="e.g. 2026-UAM-5601"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg text-[#0B1F3A]"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="lv-dept" className="block text-xs font-medium text-[#475569]">
                  Department
                </label>
                <select
                  id="lv-dept"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value as Department)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
                >
                  <option value="Data Science">Data Science</option>
                  <option value="Artificial Intelligence">Artificial Intelligence</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="lv-sem" className="block text-xs font-medium text-[#475569]">
                  Semester
                </label>
                <select
                  id="lv-sem"
                  value={semester}
                  onChange={(e) => setSemester(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                    <option key={s} value={s}>Semester {s}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="lv-start" className="block text-xs font-medium text-[#475569]">
                  Start date
                </label>
                <input
                  id="lv-start"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-[#0B1F3A]"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="lv-end" className="block text-xs font-medium text-[#475569]">
                  End date
                </label>
                <input
                  id="lv-end"
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-[#0B1F3A]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="lv-reason" className="block text-xs font-medium text-[#475569]">
                Reason for leave
              </label>
              <textarea
                id="lv-reason"
                required
                minLength={8}
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain the academic, medical, or personal reason clearly."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-[#0B1F3A]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !livenessPassed || !capturedDescriptor}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Verifying & Submitting...' : 'Submit Verified Leave Request'}
            </button>

            <div className="pt-2 text-xs text-[#475569] flex items-center justify-between">
              <span>Attending a class instead?</span>
              <Link to="/attendance" className="text-[#0F766E] font-medium hover:underline">
                Go to Attendance
              </Link>
            </div>
          </form>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0B1F3A]">Live Identity Check</h2>
                <p className="text-xs text-[#475569] mt-0.5">{hint}</p>
              </div>
              {cameraActive ? (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="px-3.5 py-2 text-xs font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  disabled={modelsLoading}
                  onClick={startVerification}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Camera className="w-3.5 h-3.5" />
                  {modelsLoading ? 'Loading...' : livenessPassed ? 'Retake Check' : 'Verify Face'}
                </button>
              )}
            </div>

            <div className="relative aspect-[4/3] w-full rounded-lg overflow-hidden bg-[#0B1F3A] border border-slate-200">
              <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
              <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover pointer-events-none" />
              {!cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 text-slate-200 space-y-2">
                  <ShieldCheck className="w-9 h-9 text-[#CCFBF1]" />
                  <p className="text-sm font-medium">
                    {livenessPassed ? 'Identity check captured' : 'Verification required before submitting'}
                  </p>
                  <p className="text-xs text-slate-300">
                    Challenge: {getChallengeInstruction(challenge)}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
