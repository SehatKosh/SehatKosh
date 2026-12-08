"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, X, ChevronRight, UserPlus, AlertCircle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  listPatientDirectory,
  searchPatientByCnic,
  type PatientDemographics,
} from "@/lib/api-client";
import { ApiError } from "@/lib/session";
import { friendlyError, initials, maskCnic, maskPhone, normalizeCnic } from "@/lib/display";

interface PatientLookupProps {
  onSelect: (patient: PatientDemographics) => void;
  onNewPatient?: () => void;
}

type Load<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; message: string };

const MRN_RE = /^[a-z]{2,}-[a-z0-9-]*\d[a-z0-9-]*$/i;

/**
 * Step 1 of the registrar flow. The backend search only matches a full CNIC or an
 * exact medical ID, so names and partial values are matched client-side against
 * the patient directory the server already exposes.
 */
export function PatientLookup({ onSelect, onNewPatient }: PatientLookupProps) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [directory, setDirectory] = useState<Load<PatientDemographics[]>>({ status: "loading" });
  const [exact, setExact] = useState<Load<PatientDemographics | null>>({ status: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const exactSeq = useRef(0);

  const loadDirectory = useCallback(() => {
    setDirectory({ status: "loading" });
    listPatientDirectory()
      .then((data) => setDirectory({ status: "ready", data }))
      .catch((err) => setDirectory({ status: "error", message: friendlyError(err) }));
  }, []);

  useEffect(loadDirectory, [loadDirectory]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const term = debounced.trim();
  const cnic = normalizeCnic(term);
  const mrnLike = !cnic && MRN_RE.test(term);

  const localMatches = useMemo(() => {
    if (directory.status !== "ready") return [];
    if (!term) return directory.data;
    const lower = term.toLowerCase();
    const digits = term.replace(/[\s-]/g, "");
    const tokens = lower.split(/\s+/).filter(Boolean);
    return directory.data.filter((p) => {
      const name = p.name.toLowerCase();
      if (tokens.every((t) => name.includes(t))) return true;
      if (p.mrn.toLowerCase().includes(lower)) return true;
      if (/^\d{3,12}$/.test(digits) && p.cnic_masked.replace(/\D/g, "").startsWith(digits)) return true;
      return false;
    });
  }, [directory, term]);

  const runExact = useCallback(async (value: string) => {
    const seq = ++exactSeq.current;
    setExact({ status: "loading" });
    try {
      const row = await searchPatientByCnic(value);
      if (seq === exactSeq.current) setExact({ status: "ready", data: row });
    } catch (err) {
      if (seq !== exactSeq.current) return;
      if (err instanceof ApiError && err.status === 404) setExact({ status: "ready", data: null });
      else setExact({ status: "error", message: friendlyError(err) });
    }
  }, []);

  // Full CNIC → server lookup. Medical ID with no local hit → server lookup.
  useEffect(() => {
    if (cnic) runExact(cnic);
    else if (mrnLike && localMatches.length === 0 && directory.status !== "loading") runExact(term.toUpperCase());
    else {
      exactSeq.current++;
      setExact({ status: "idle" });
    }
  }, [cnic, mrnLike, term, localMatches.length, directory.status, runExact]);

  const results = useMemo(() => {
    const out = [...(cnic ? [] : localMatches)];
    if (exact.status === "ready" && exact.data && !out.some((p) => p.id === exact.data!.id)) out.unshift(exact.data);
    return out;
  }, [cnic, localMatches, exact]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setDebounced(query);
  };

  const clear = () => {
    setQuery("");
    setDebounced("");
    inputRef.current?.focus();
  };

  const loading =
    exact.status === "loading" || (directory.status === "loading" && !cnic) || query.trim() !== term;
  const error =
    exact.status === "error" ? exact.message : directory.status === "error" && !cnic ? directory.message : "";
  const retry = () => {
    if (exact.status === "error") runExact(cnic ?? term.toUpperCase());
    if (directory.status === "error") loadDirectory();
  };

  return (
    <div className="space-y-6">
      <form onSubmit={submit} role="search" className="flex gap-3">
        <label htmlFor="patient-lookup-input" className="sr-only">
          Patient name, CNIC or medical ID
        </label>
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-6 w-6 text-slate-400" aria-hidden />
          <input
            id="patient-lookup-input"
            ref={inputRef}
            autoFocus
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name or CNIC, e.g. Ali or 37405-1234567-1"
            className="w-full h-14 rounded-lg border border-slate-300 bg-white pl-14 pr-14 text-xl text-slate-900 placeholder:text-slate-400 focus:border-primary focus:outline-none focus-visible:outline-2 focus-visible:outline-primary"
            style={{ minHeight: 56, fontSize: 20 }}
          />
          {query && (
            <button
              type="button"
              onClick={clear}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 h-11 w-11 rounded-md flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-6 w-6" />
            </button>
          )}
        </div>
        <Button type="submit" id="lookup-search-btn" size="lg" className="h-14 px-8">
          Search
        </Button>
      </form>

      <div className="flex items-baseline justify-between gap-4 min-h-[28px]">
        <h3 className="text-lg font-semibold text-slate-900">
          {term ? "Matching patients" : "All registered patients"}
          {!loading && !error && (
            <span className="ml-2 font-normal text-slate-500">({results.length})</span>
          )}
        </h3>
        <p className="text-base text-slate-500">Search by name, full CNIC or medical ID.</p>
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-white p-6 flex items-center gap-4">
          <AlertCircle className="h-7 w-7 text-red-600 shrink-0" aria-hidden />
          <p className="flex-1 text-lg text-slate-900">{error} Check the connection and try again.</p>
          <Button variant="outline" onClick={retry} className="gap-2">
            <RotateCw className="h-5 w-5" /> Retry
          </Button>
        </div>
      ) : loading ? (
        <ul aria-busy="true" aria-label="Loading patients" className="space-y-3">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-[104px] rounded-lg border border-slate-200 bg-white p-5 flex items-center gap-5">
              <div className="h-14 w-14 rounded-full bg-slate-100" />
              <div className="flex-1 space-y-3">
                <div className="h-5 w-56 rounded bg-slate-100" />
                <div className="h-4 w-80 rounded bg-slate-100" />
              </div>
            </li>
          ))}
        </ul>
      ) : results.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center space-y-4">
          <p className="text-xl font-semibold text-slate-900">No patient found.</p>
          <p className="text-lg text-slate-600">Check the spelling or try the CNIC.</p>
          {onNewPatient && (
            <Button variant="outline" onClick={onNewPatient} id="new-patient-from-lookup" className="gap-2">
              <UserPlus className="h-5 w-5" /> Register a new patient
            </Button>
          )}
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Patients">
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p)}
                className="w-full text-left rounded-lg border border-slate-200 bg-white p-5 flex items-center gap-5 hover:border-primary hover:bg-blue-50/40 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="h-14 w-14 rounded-full bg-slate-100 text-slate-700 text-lg font-semibold flex items-center justify-center shrink-0" aria-hidden>
                  {initials(p.name)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-xl font-semibold text-slate-900 truncate">{p.name}</span>
                  <span className="block text-base text-slate-600 mt-1">
                    {p.age > 0 ? `${p.age} years` : "Age not recorded"}, {p.gender}, blood group {p.blood_group || "unknown"}
                  </span>
                  <span className="block text-base text-slate-500 mt-1 tabular-nums">
                    CNIC {maskCnic(p.cnic_masked)} &nbsp; Phone {maskPhone(p.phone_masked)} &nbsp; ID {p.mrn}
                  </span>
                </span>
                <span className="hidden sm:flex items-center gap-1 text-base font-semibold text-primary shrink-0">
                  Select <ChevronRight className="h-5 w-5" aria-hidden />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
