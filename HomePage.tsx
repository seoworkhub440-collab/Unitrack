import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, CalendarOff, Lock, ArrowRight, Mail, Clock, Building2 } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { AlertBanner } from '../components/AlertBanner';
import { apiRequest } from '../lib/api';

const CAMPUS_IMG = '/assets/aistudio/image_2c5ee657.png';

const PORTAL_ACTIONS = [
  {
    to: '/attendance',
    title: 'Mark Attendance',
    subtitle: 'Live camera & liveness verification',
    icon: Camera,
    primary: true,
  },
  {
    to: '/leave',
    title: 'Student Leave Request',
    subtitle: 'Submit verified absence dates',
    icon: CalendarOff,
    primary: false,
  },
  {
    to: '/login',
    title: 'Faculty & Admin Portal',
    subtitle: 'Classes, schedules & reports',
    icon: Lock,
    primary: false,
  },
];

export function HomePage() {
  const [contactEmail, setContactEmail] = useState('attendance@university.edu');
  const [serverTime, setServerTime] = useState('');
  const [contactForm, setContactForm] = useState({
    name: '',
    email: '',
    department: 'Data Science',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    apiRequest<{ contactEmail: string; serverTimeKarachi: string }>('/api/public/config')
      .then((res) => {
        if (res.contactEmail) setContactEmail(res.contactEmail);
        if (res.serverTimeKarachi) setServerTime(res.serverTimeKarachi);
      })
      .catch(() => {});
  }, []);

  async function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/public/contact', {
        method: 'POST',
        body: JSON.stringify(contactForm),
      });
      setFeedback({ tone: 'success', text: res.message });
      setContactForm({ name: '', email: '', department: 'Data Science', message: '' });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to send inquiry right now.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PublicLayout>
      {/* Clean University Workspace Entry: Visual left + 3 Core Actions grouped on the right side */}
      <section className="max-w-6xl mx-auto px-6 pt-10 pb-12 lg:pt-14 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left: Clean architectural campus visual */}
          <div className="lg:col-span-7 relative rounded-2xl overflow-hidden border border-slate-200 bg-[#0B1F3A] min-h-[280px] sm:min-h-[360px]">
            <img
              src={CAMPUS_IMG}
              alt="Aerial view of the red-brick university campus building with central dome and lawn"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B1F3A]/85 via-[#0B1F3A]/20 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 text-white">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                UniTrack Attendance Portal
              </h1>
              <p className="text-sm text-slate-200 mt-1.5">
                Departments of Data Science &amp; Artificial Intelligence
              </p>
            </div>
          </div>

          {/* Right: Grouped Quick-Access Side Panel */}
          <aside
            aria-label="Portal services"
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-6"
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-[#0B1F3A]">Quick Access</h2>
                <span className="text-xs text-[#475569]">Semesters 1–8</span>
              </div>

              <div className="space-y-3">
                {PORTAL_ACTIONS.map((action) => {
                  const Icon = action.icon;
                  return (
                    <Link
                      key={action.to}
                      to={action.to}
                      className={`group flex items-center justify-between gap-4 p-4 rounded-xl border transition-all ${
                        action.primary
                          ? 'bg-[#0F766E] border-[#0F766E] text-white hover:bg-[#0D655E]'
                          : 'bg-[#F8FAFC] border-slate-200 text-[#0B1F3A] hover:border-[#0F766E] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span
                          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                            action.primary
                              ? 'bg-white/15 text-white'
                              : 'bg-[#CCFBF1] text-[#0F766E]'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold leading-tight truncate">
                            {action.title}
                          </p>
                          <p
                            className={`text-xs mt-1 truncate ${
                              action.primary ? 'text-[#CCFBF1]' : 'text-[#475569]'
                            }`}
                          >
                            {action.subtitle}
                          </p>
                        </div>
                      </div>
                      <ArrowRight
                        className={`w-4 h-4 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                          action.primary ? 'text-white' : 'text-[#475569] group-hover:text-[#0F766E]'
                        }`}
                      />
                    </Link>
                  );
                })}
              </div>
            </div>

            {serverTime && (
              <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-[#475569] tabular-nums">
                <span>Asia/Karachi</span>
                <span>{serverTime}</span>
              </div>
            )}
          </aside>
        </div>
      </section>

      {/* Contact Us Only */}
      <section id="contact" className="max-w-6xl mx-auto px-6 pb-16 lg:pb-20">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-5 bg-[#0B1F3A] text-white p-7 sm:p-9 flex flex-col justify-between gap-8">
            <div className="space-y-3">
              <h2 className="text-2xl font-bold tracking-tight">Contact Us</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Questions about enrollment, schedules, or portal access? Reach the Attendance Office.
              </p>
            </div>

            <div className="space-y-4 text-sm">
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-[#CCFBF1] mt-0.5 shrink-0" />
                <a href={`mailto:${contactEmail}`} className="text-slate-100 hover:text-[#CCFBF1] transition-colors">
                  {contactEmail}
                </a>
              </div>
              <div className="flex items-start gap-3">
                <Building2 className="w-4 h-4 text-[#CCFBF1] mt-0.5 shrink-0" />
                <span className="text-slate-200">Data Science · Artificial Intelligence</span>
              </div>
              <div className="flex items-start gap-3">
                <Clock className="w-4 h-4 text-[#CCFBF1] mt-0.5 shrink-0" />
                <span className="text-slate-200">PKT (UTC+5)</span>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleContactSubmit}
            className="lg:col-span-7 p-7 sm:p-9 space-y-4"
          >
            {feedback && (
              <AlertBanner
                tone={feedback.tone}
                message={feedback.text}
                onDismiss={() => setFeedback(null)}
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="contact-name" className="block text-xs font-medium text-[#475569]">
                  Full name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  minLength={2}
                  value={contactForm.name}
                  onChange={(e) => setContactForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-[#F8FAFC] focus:bg-white text-[#0B1F3A]"
                  placeholder="Your name"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="contact-email" className="block text-xs font-medium text-[#475569]">
                  Email address
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={contactForm.email}
                  onChange={(e) => setContactForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-[#F8FAFC] focus:bg-white text-[#0B1F3A]"
                  placeholder="name@university.edu"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="contact-dept" className="block text-xs font-medium text-[#475569]">
                Department
              </label>
              <select
                id="contact-dept"
                value={contactForm.department}
                onChange={(e) => setContactForm((p) => ({ ...p, department: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-[#F8FAFC] focus:bg-white text-[#0B1F3A]"
              >
                <option value="Data Science">Data Science</option>
                <option value="Artificial Intelligence">Artificial Intelligence</option>
                <option value="Administration">Administration</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="contact-message" className="block text-xs font-medium text-[#475569]">
                Message
              </label>
              <textarea
                id="contact-message"
                required
                minLength={10}
                rows={3}
                value={contactForm.message}
                onChange={(e) => setContactForm((p) => ({ ...p, message: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-[#F8FAFC] focus:bg-white text-[#0B1F3A]"
                placeholder="How can we help?"
              />
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-60 transition-colors"
              >
                {submitting ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        </div>
      </section>
    </PublicLayout>
  );
}
