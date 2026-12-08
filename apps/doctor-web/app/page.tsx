import Link from "next/link";
import { Smartphone, Stethoscope } from "lucide-react";

const ROLES = [
  {
    name: "Consulting doctor",
    does: "Look up a patient by CNIC, request access, and read the records the patient approves for the visit.",
  },
  {
    name: "Help desk",
    does: "Register walk-in patients, check CNICs, and send them to the right doctor queue.",
  },
  {
    name: "Hospital administrator",
    does: "Manage staff, rosters, and departments for one facility.",
  },
  {
    name: "Platform admin",
    does: "Approve new facilities, review the access log, and sign off on emergency access.",
  },
  {
    name: "Researcher",
    does: "Work with anonymised datasets. No names, CNICs, or contact details.",
  },
];

const ACCESS_STEPS = [
  {
    title: "Doctor sends a request",
    body: "From the clinical portal, after finding the patient by CNIC. The request lists which records are needed and for how long.",
  },
  {
    title: "Patient approves on their phone",
    body: "The SehatKosh app shows the request. The patient can approve, narrow it, or decline.",
  },
  {
    title: "Access ends on its own",
    body: "When the time window closes, the records disappear from the portal. Every view is logged.",
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <header className="border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-baseline gap-2">
            <span className="text-lg font-semibold tracking-tight">SehatKosh</span>
            <span className="hidden sm:inline text-sm text-slate-500">Clinical portal</span>
          </Link>
          <nav className="flex items-center gap-2">
            <a
              href="/api/download/android"
              className="hidden sm:inline-block text-sm font-medium text-slate-600 hover:text-slate-900 px-3 py-2 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
              id="nav-download"
            >
              Patient app
            </a>
            <Link
              href="/login"
              className="text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 px-4 py-2 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              id="nav-signin"
            >
              Sign in
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero: what the portal is, plus the one thing a doctor actually sees */}
        <section className="border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-6 py-16 md:py-24 grid gap-12 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <h1 className="text-4xl md:text-5xl font-semibold tracking-tight leading-[1.1] max-w-xl">
                Patient records, opened only with the patient&rsquo;s approval.
              </h1>
              <p className="mt-6 text-lg text-slate-600 leading-relaxed max-w-lg">
                Patients keep their medical history in the SehatKosh app. Doctors
                and hospital staff sign in here to request access, run front-desk
                triage, and manage their facility.
              </p>
              <div className="mt-10 flex flex-col sm:flex-row gap-3">
                <Link
                  href="/login"
                  className="inline-flex items-center justify-center gap-2 font-medium text-white bg-blue-700 hover:bg-blue-800 px-5 py-3 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  id="hero-signin"
                >
                  <Stethoscope className="h-4 w-4" aria-hidden />
                  Sign in with a staff profile
                </Link>
                <a
                  href="/api/download/android"
                  className="inline-flex items-center justify-center gap-2 font-medium text-slate-800 border border-slate-300 hover:border-slate-400 hover:bg-slate-50 px-5 py-3 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  id="hero-download"
                >
                  <Smartphone className="h-4 w-4" aria-hidden />
                  Get the patient app (Android)
                </a>
              </div>
              <p className="mt-4 text-sm text-slate-500">
                Demo build: choose any seeded profile on the sign-in screen. No password needed.
              </p>
            </div>

            {/* Sample access request, as shown in the doctor portal */}
            <figure className="rounded-lg border border-slate-300 bg-white shadow-[0_1px_0_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
                <span className="text-sm font-medium">Access request</span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
                  Waiting for patient
                </span>
              </div>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="grid grid-cols-[8rem_1fr] gap-4 px-5 py-3">
                  <dt className="text-slate-500">Patient CNIC</dt>
                  <dd className="tabular-nums">35202-•••••••-3</dd>
                </div>
                <div className="grid grid-cols-[8rem_1fr] gap-4 px-5 py-3">
                  <dt className="text-slate-500">Requested by</dt>
                  <dd>Dr. A. Raza, General Medicine</dd>
                </div>
                <div className="grid grid-cols-[8rem_1fr] gap-4 px-5 py-3">
                  <dt className="text-slate-500">Records</dt>
                  <dd>Prescriptions, lab results, allergies</dd>
                </div>
                <div className="grid grid-cols-[8rem_1fr] gap-4 px-5 py-3">
                  <dt className="text-slate-500">Access window</dt>
                  <dd>24 hours from approval</dd>
                </div>
              </dl>
              <figcaption className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-500 rounded-b-lg">
                Example. The patient sees the same details in their app before deciding.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* How access works: a real sequence, so it is numbered */}
        <section className="border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-6 py-16 md:py-20">
            <h2 className="text-2xl font-semibold tracking-tight">How record access works</h2>
            <ol className="mt-10 grid gap-10 md:grid-cols-3">
              {ACCESS_STEPS.map((step, i) => (
                <li key={step.title} className="border-t-2 border-slate-900 pt-5">
                  <p className="text-sm text-slate-500 tabular-nums">Step {i + 1}</p>
                  <h3 className="mt-1 font-semibold">{step.title}</h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed max-w-sm">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Who signs in */}
        <section className="border-b border-slate-200 bg-slate-50">
          <div className="max-w-6xl mx-auto px-6 py-16 md:py-20 grid gap-10 lg:grid-cols-[18rem_1fr]">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">Who signs in here</h2>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                Each profile opens its own workspace. What you can see depends on your role and facility.
              </p>
              <Link
                href="/login"
                className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-blue-700 hover:text-blue-800 underline underline-offset-4 decoration-blue-300 hover:decoration-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-sm"
                id="professional-signin"
              >
                Choose your profile
              </Link>
            </div>
            <dl className="divide-y divide-slate-200 border-y border-slate-200 bg-white">
              {ROLES.map((role) => (
                <div key={role.name} className="grid gap-1 px-5 py-4 sm:grid-cols-[13rem_1fr] sm:gap-6">
                  <dt className="font-medium">{role.name}</dt>
                  <dd className="text-sm text-slate-600 leading-relaxed">{role.does}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Patient app */}
        <section id="download">
          <div className="max-w-6xl mx-auto px-6 py-16 md:py-20 grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
            <div className="max-w-xl">
              <h2 className="text-2xl font-semibold tracking-tight">For patients</h2>
              <p className="mt-3 text-slate-600 leading-relaxed">
                Keep prescriptions and reports on your phone, scan paper
                prescriptions into your record, and decide which doctor sees
                what. Records stay on your device unless you share them.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
              <a
                href="/api/download/android"
                className="inline-flex items-center justify-center gap-2 font-medium text-white bg-slate-900 hover:bg-slate-800 px-5 py-3 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                id="download-android"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
                  <path d="M17.523 2.625a.75.75 0 00-1.048.177L14.8 5.32a8.25 8.25 0 00-5.6 0L7.525 2.802a.75.75 0 10-1.225.866L7.9 5.88A8.25 8.25 0 004.5 12.75v.75h15v-.75a8.25 8.25 0 00-3.4-6.87l1.6-2.212a.75.75 0 00-.177-1.048zM9 10.5a.75.75 0 110-1.5.75.75 0 010 1.5zm6 0a.75.75 0 110-1.5.75.75 0 010 1.5zM4.5 14.25v5.25a2.25 2.25 0 002.25 2.25h10.5a2.25 2.25 0 002.25-2.25v-5.25h-15z" />
                </svg>
                Download for Android (APK)
              </a>
              <span id="download-ios" className="text-sm text-slate-500 px-1">
                iOS build not available yet
              </span>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col sm:flex-row gap-4 sm:items-center sm:justify-between text-sm text-slate-500">
          <p>&copy; {new Date().getFullYear()} SehatKosh</p>
          <div className="flex gap-6">
            <a href="#" className="hover:text-slate-900">Privacy</a>
            <a href="#" className="hover:text-slate-900">Terms</a>
            <a href="#" className="hover:text-slate-900">Contact</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
