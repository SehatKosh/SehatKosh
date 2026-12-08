"use client";

import React, { useEffect, useState } from "react";
import { Search, User, Phone, AlertCircle, X, CheckCircle2, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Patient } from "@/lib/mockData";
import { searchPatientByCnic, type PatientDemographics } from "@/lib/api-client";
import { ApiError, errorMessage, fetchDoctorProfiles, type SessionProfile } from "@/lib/session";
import { cn } from "@/lib/utils";

interface PatientLookupProps {
  onDispatch: (patient: Patient, doctorId: string, doctorName: string) => void;
  onNewPatient?: () => void;
}

function detectFormat(v: string): string {
  if (/^\d{5}-\d{7}-\d$/.test(v)) return "cnic";
  if (/^03\d{2}-\d{7}$/.test(v) || /^03\d{9}$/.test(v)) return "phone";
  if (/^SK-\d{4}-[A-Z]$/i.test(v)) return "mrn";
  return "unknown";
}

function formatCnicMaskInput(value: string): string {
  // If user is typing digits or dashed format
  const clean = value.replace(/[^\d-]/g, "");
  if (!clean.includes("-") && clean.length > 5) {
    if (clean.length <= 12) {
      return `${clean.slice(0, 5)}-${clean.slice(5)}`;
    }
    return `${clean.slice(0, 5)}-${clean.slice(5, 12)}-${clean.slice(12, 13)}`;
  }
  return value;
}

export function PatientLookup({ onDispatch, onNewPatient }: PatientLookupProps) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<Patient | null>(null);
  const [demo, setDemo] = useState<PatientDemographics | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState("");
  const [timeSlot, setTimeSlot] = useState("immediate");
  const [doctors, setDoctors] = useState<SessionProfile[]>([]);
  const [doctorsError, setDoctorsError] = useState("");

  useEffect(() => {
    fetchDoctorProfiles()
      .then(setDoctors)
      .catch((err) => setDoctorsError(errorMessage(err)));
  }, []);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setNotFound(false);
    setLookupError("");

    try {
      const data = await searchPatientByCnic(query.trim());
      if (data) {
        const initials =
          data.name
            .split(" ")
            .map((n) => n[0])
            .slice(0, 2)
            .join("")
            .toUpperCase() || "PT";

        const mappedPatient: Patient = {
          id: data.id,
          name: data.name,
          initials,
          age: data.age,
          gender: data.gender === "Female" ? "Female" : "Male",
          bloodGroup: data.blood_group,
          medicalId: data.mrn,
          phone: data.phone_masked,
          allergies: [],
          chronicConditions: [],
          lastEncounterDate: new Date().toISOString().split("T")[0],
          lastEncounterReason: "Consultation Request",
          activeDrugCount: 0,
          hasContraindication: false,
          // No grant yet — expiry is set by the server when the patient approves.
          accessStatus: "pending",
          accessExpiresAt: "",
          vitalsStatus: "normal",
          lastHR: 75,
          lastSpO2: 98,
        };

        setResult(mappedPatient);
        setDemo(data);
        setNotFound(false);
        if (doctors[0]) setSelectedDoctor(doctors[0].id);
      } else {
        setResult(null);
        setNotFound(true);
      }
    } catch (err) {
      setResult(null);
      setDemo(null);
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setLookupError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleClear = () => {
    setQuery("");
    setResult(null);
    setDemo(null);
    setNotFound(false);
    setLookupError("");
  };

  const handleDispatch = () => {
    if (!result || !selectedDoctor) return;
    const doc = doctors.find((d) => d.id === selectedDoctor);
    onDispatch(result, selectedDoctor, doc?.display_name ?? "Doctor");
  };

  const fmt = detectFormat(query);

  return (
    <div className="space-y-5">
      {/* Search bar */}
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            id="patient-lookup-input"
            autoFocus
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(formatCnicMaskInput(e.target.value));
              setNotFound(false);
            }}
            placeholder="Search by CNIC (XXXXX-XXXXXXX-X), Phone, or MRN..."
            className="w-full pl-9 pr-9 py-2.5 text-sm border border-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 font-clinical"
          />
          {query && (
            <button type="button" onClick={handleClear} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Button type="submit" id="lookup-search-btn" disabled={loading} className="gap-2">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Search
        </Button>
      </form>

      {/* Format hint */}
      {query && (
        <p className="text-[11px] text-muted-foreground -mt-2">
          Detected format:{" "}
          <span className={`font-semibold ${fmt === "unknown" ? "text-amber-500" : "text-primary"}`}>
            {fmt === "cnic" ? "CNIC Number" : fmt === "phone" ? "Phone Number" : fmt === "mrn" ? "Medical Record Number" : "Unknown — try CNIC, phone, or MRN"}
          </span>
        </p>
      )}

      {fmt === "phone" && (
        <p className="text-[11px] text-amber-600 -mt-2">
          Phone lookup is not supported by the backend search yet — use CNIC or MRN.
        </p>
      )}

      {lookupError && (
        <div role="alert" className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {lookupError}
        </div>
      )}

      {/* Not found — offer new patient */}
      {notFound && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600">
            <AlertCircle className="h-4 w-4 shrink-0" />
            No patient found for <strong className="font-clinical">{query}</strong>. Verify CNIC, phone, or MRN.
          </div>
          {onNewPatient && (
            <button
              onClick={onNewPatient}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-primary/40 text-xs text-primary font-semibold hover:bg-primary/5 transition-colors"
              id="new-patient-from-lookup"
            >
              <User className="h-3.5 w-3.5" />
              Register New Patient
            </button>
          )}
        </div>
      )}

      {/* Result card */}
      {result && (
        <div className="bg-white border border-border rounded-2xl overflow-hidden shadow-sm">
          {/* Identity strip — Privacy Sandbox: no clinical data shown */}
          <div className="bg-slate-50 px-5 py-3 border-b border-border flex items-center gap-3">
            <div className="h-12 w-12 rounded-full bg-primary/10 border-2 border-primary/20 flex items-center justify-center shrink-0">
              <span className="text-base font-black text-primary">{result.initials ?? "?"}</span>
            </div>
            <div>
              <h3 className="text-sm font-bold text-foreground">{result.name ?? "—"}</h3>
              <p className="text-xs text-muted-foreground">{result.age ?? "—"}y · {result.gender ?? "—"} · Blood Group: <strong>{result.bloodGroup ?? "—"}</strong></p>
            </div>
            <div className="ml-auto text-right">
              <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-wide">Privacy Sandbox Active</p>
              <p className="text-[10px] text-muted-foreground">Clinical history hidden from Help Desk</p>
            </div>
          </div>

          {/* Demographics only */}
          <div className="px-5 py-4 grid grid-cols-2 gap-3 text-xs">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-0.5">CNIC</p>
              <p className="font-clinical text-foreground">{demo?.cnic_masked ?? "—"}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-0.5">Phone</p>
              <p className="font-clinical text-foreground">{demo?.phone_masked ?? "—"}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-0.5">MRN</p>
              <p className="font-clinical font-semibold text-primary">{result.medicalId ?? "—"}</p>
            </div>
          </div>

          {/* Consultation & Room Assignment Engine */}
          <div className="px-5 pb-5 space-y-4 border-t border-border pt-4">
            <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Consultation & Room Assignment
            </h4>

            {/* Doctor dropdown */}
            <div>
              <label className="text-[11px] font-semibold text-foreground block mb-1.5">
                Attending Doctor <span className="text-red-500">*</span>
              </label>
              <select
                id="dispatch-doctor-select"
                value={selectedDoctor}
                onChange={(e) => setSelectedDoctor(e.target.value)}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">— Select doctor —</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.display_name}
                  </option>
                ))}
              </select>
              {doctorsError && <p className="text-[11px] text-red-600 mt-1">{doctorsError}</p>}
            </div>


            {/* Time slot picker */}
            <div>
              <label className="text-[11px] font-semibold text-foreground block mb-1.5">
                <Clock className="h-3 w-3 inline mr-1" />
                Time Slot
              </label>
              <div className="flex gap-2">
                {[
                  { value: "immediate", label: "Immediate Triage" },
                  { value: "scheduled", label: "Scheduled Appt." },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTimeSlot(opt.value)}
                    className={cn("flex-1 py-2 px-3 rounded-lg text-xs font-semibold border transition-all",
                      timeSlot === opt.value
                        ? "bg-primary text-white border-primary shadow-sm"
                        : "bg-white text-muted-foreground border-border hover:border-primary/40")}
                    id={`timeslot-${opt.value}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground">Access duration is set by the server when the patient approves.</p>

            <Button
              id="request-mobile-approval"
              className="w-full gap-2"
              disabled={!selectedDoctor}
              onClick={handleDispatch}
            >
              <Phone className="h-4 w-4" />
              Dispatch Mobile Access Request
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
