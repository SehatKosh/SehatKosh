import React, { createContext, useCallback, useContext, useState } from "react";

export type ConsentStatus = "pending" | "approved";

export type ConsentEntry = {
  id: string;
  doctor: string;
  specialty: string;
  facility: string;
  /** Short human scope, e.g. "Full history · 24 hours" */
  scope: string;
  status: ConsentStatus;
  expiresLabel?: string;
};

type ConsentContextValue = {
  consents: ConsentEntry[];
  pending: ConsentEntry[];
  approve: (id: string) => void;
  reject: (id: string) => void;
  revoke: (id: string) => void;
};

const INITIAL_CONSENTS: ConsentEntry[] = [
  {
    id: "c1",
    doctor: "Dr. Ayesha Malik",
    specialty: "Cardiology",
    facility: "PIMS",
    scope: "Full history · 24 hours",
    status: "pending",
  },
  {
    id: "c2",
    doctor: "Dr. Tariq Khan",
    specialty: "Cardiology",
    facility: "Shifa International",
    scope: "Full history · View only",
    status: "approved",
    expiresLabel: "Ends in 3h 15m",
  },
];

const ConsentContext = createContext<ConsentContextValue | null>(null);

export function ConsentProvider({ children }: { children: React.ReactNode }) {
  const [consents, setConsents] = useState<ConsentEntry[]>(INITIAL_CONSENTS);

  const approve = useCallback(
    (id: string) =>
      setConsents((prev) =>
        prev.map((c) =>
          c.id === id ? { ...c, status: "approved", expiresLabel: "Ends in 24h" } : c
        )
      ),
    []
  );

  const remove = useCallback(
    (id: string) => setConsents((prev) => prev.filter((c) => c.id !== id)),
    []
  );

  return (
    <ConsentContext.Provider
      value={{
        consents,
        pending: consents.filter((c) => c.status === "pending"),
        approve,
        reject: remove,
        revoke: remove,
      }}
    >
      {children}
    </ConsentContext.Provider>
  );
}

export function useConsents(): ConsentContextValue {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error("useConsents must be used inside ConsentProvider");
  return ctx;
}
