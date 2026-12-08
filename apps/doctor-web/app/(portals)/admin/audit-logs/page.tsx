"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Search, Download, AlertCircle, RotateCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchAuditLogs, listPatientDirectory, type AuditLogEntry } from "@/lib/api-client";
import { fetchProfiles } from "@/lib/session";
import { formatDateTime, friendlyError } from "@/lib/display";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;

// Plain-language names for backend action codes. Unknown codes are title-cased.
const ACTION_LABELS: Record<string, string> = {
  BREAK_GLASS_OVERRIDE: "Emergency access",
  BREAK_GLASS_AUTHORIZER: "Emergency access approved",
  CONSENT_DISPATCH: "Access request sent",
  CONSENT_EXPIRED_ACCESS_ATTEMPT: "Opened after access ended",
  DOSSIER_VIEW: "Record opened",
  ATTACHMENT_LIST: "Attachments listed",
  ATTACHMENT_UPLOAD: "Attachment uploaded",
  ATTACHMENT_VIEW: "Attachment viewed",
  ENCOUNTER_CREATE: "Visit note created",
  ENCOUNTER_UPDATE: "Visit note edited",
  ENCOUNTER_AMEND: "Visit note amended",
  ENCOUNTER_FINALIZE: "Visit note signed",
  FHIR_BUNDLE_INGESTION: "Records imported",
  INGESTION_REJECTED: "Import rejected",
  RESEARCH_DATA_EXPORT: "Research data exported",
  QUORUM_ACTION_REQUESTED: "Two-admin approval requested",
  STAGING_PROMOTE: "Imported record approved",
  UNAUTHORIZED_ACCESS_ATTEMPT: "Blocked access attempt",
  PROMPT_INJECTION_DETECTED: "Unsafe input blocked",
};

function actionLabel(code: string): string {
  if (ACTION_LABELS[code]) return ACTION_LABELS[code];
  const s = code.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const isEmergency = (code: string) => code.startsWith("BREAK_GLASS");

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogEntry[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [people, setPeople] = useState<Record<string, string>>({});
  const [patients, setPatients] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("all");
  const [page, setPage] = useState(0);

  const load = useCallback(() => {
    setLoadError("");
    setLogs(null);
    fetchAuditLogs()
      .then(setLogs)
      .catch((err) => setLoadError(friendlyError(err)));
    // Names are optional: rows fall back to a short reference if these fail.
    fetchProfiles()
      .then((ps) => setPeople(Object.fromEntries(ps.map((p) => [p.id, p.display_name]))))
      .catch(() => {});
    listPatientDirectory()
      .then((ps) => setPatients(Object.fromEntries(ps.map((p) => [p.id, p.mrn]))))
      .catch(() => {});
  }, []);

  useEffect(load, [load]);

  const actor = (id: string) => people[id] ?? (id ? `Staff ${id.slice(0, 8)}` : "System");
  const patientRef = (id?: string | null) => (!id ? "—" : patients[id] ?? `Patient ${id.slice(0, 8)}`);

  const actionTypes = useMemo(
    () => Array.from(new Set((logs ?? []).map((l) => l.action_type))).sort((a, b) => actionLabel(a).localeCompare(actionLabel(b))),
    [logs]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (logs ?? [])
      .filter((l) => action === "all" || l.action_type === action)
      .filter((l) => {
        if (!q) return true;
        return [actor(l.actor_id), patientRef(l.patient_id), actionLabel(l.action_type)]
          .some((v) => v.toLowerCase().includes(q));
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs, search, action, people, patients]);

  useEffect(() => setPage(0), [search, action]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const rows = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  const exportCsv = () => {
    const header = ["Time", "Staff", "Action", "Patient", "Severity"];
    const lines = filtered.map((l) =>
      [l.timestamp, actor(l.actor_id), actionLabel(l.action_type), patientRef(l.patient_id), l.severity]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(",")
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit_log_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="px-8 py-8 max-w-6xl mx-auto w-full space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold text-slate-900">Audit log</h1>
          <p className="text-lg text-slate-600 mt-2">Every time someone opens, changes or shares patient data. Entries cannot be edited.</p>
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!filtered.length} id="export-csv-btn" className="gap-2">
          <Download className="h-5 w-5" /> Download CSV
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" aria-hidden />
          <input
            type="text"
            id="audit-search"
            aria-label="Search by staff, patient or action"
            placeholder="Search staff, patient or action"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-12 w-80 pl-11 pr-4 text-lg border border-slate-300 rounded-md bg-white focus:outline-none focus:border-primary"
          />
        </div>
        <label htmlFor="audit-action" className="sr-only">Action type</label>
        <select
          id="audit-action"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="h-12 rounded-md border border-slate-300 bg-white px-4 text-lg text-slate-900 focus:outline-none focus:border-primary"
        >
          <option value="all">All actions</option>
          {actionTypes.map((t) => <option key={t} value={t}>{actionLabel(t)}</option>)}
        </select>
        {logs && <span className="text-base text-slate-600">{filtered.length} of {logs.length} entries</span>}
      </div>

      {loadError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-white p-6 flex flex-wrap items-center gap-4">
          <AlertCircle className="h-7 w-7 text-red-600 shrink-0" aria-hidden />
          <p className="flex-1 text-lg text-slate-900">{loadError} The audit log could not be loaded.</p>
          <Button variant="outline" onClick={load} className="gap-2"><RotateCw className="h-5 w-5" /> Retry</Button>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <table className="w-full text-left text-base">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr className="text-slate-700">
                <th scope="col" className="px-5 py-4 font-semibold w-56">Time</th>
                <th scope="col" className="px-5 py-4 font-semibold">Staff</th>
                <th scope="col" className="px-5 py-4 font-semibold">Action</th>
                <th scope="col" className="px-5 py-4 font-semibold">Patient</th>
              </tr>
            </thead>
            <tbody>
              {logs === null ? (
                [0, 1, 2, 3, 4].map((i) => (
                  <tr key={i} className="h-14 border-b border-slate-100"><td colSpan={4}><div className="mx-5 h-4 rounded bg-slate-100" /></td></tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-12 text-center text-lg text-slate-600">
                    {logs.length === 0 ? "No activity recorded yet." : "No entries match these filters."}
                  </td>
                </tr>
              ) : (
                rows.map((l) => {
                  const em = isEmergency(l.action_type);
                  return (
                    <tr key={l.id} className={cn("h-14 border-b border-slate-100 last:border-0", em && "bg-red-50")}>
                      <td className={cn("px-5 py-3 tabular-nums text-slate-700", em && "border-l-4 border-red-600")}>{formatDateTime(l.timestamp)}</td>
                      <td className="px-5 py-3 text-slate-900">{actor(l.actor_id)}</td>
                      <td className="px-5 py-3">
                        {em ? (
                          <span className="inline-flex items-center gap-2 font-semibold text-red-700">
                            <ShieldAlert className="h-5 w-5" aria-hidden /> {actionLabel(l.action_type)}
                          </span>
                        ) : (
                          <span className="text-slate-900">{actionLabel(l.action_type)}</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-slate-700 tabular-nums">{patientRef(l.patient_id)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {logs && filtered.length > PAGE_SIZE && (
        <nav aria-label="Pages" className="flex items-center justify-end gap-3">
          <Button variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="text-base text-slate-700">Page {page + 1} of {pageCount}</span>
          <Button variant="outline" disabled={page >= pageCount - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </nav>
      )}
    </div>
  );
}
