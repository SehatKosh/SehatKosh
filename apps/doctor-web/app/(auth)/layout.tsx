import React from "react";
import { Heart } from "lucide-react";
import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center px-6 py-12">
      <Link href="/" className="flex items-center gap-3 mb-10 rounded-md">
        <span className="h-12 w-12 rounded-lg bg-primary flex items-center justify-center text-white">
          <Heart className="h-6 w-6" aria-hidden />
        </span>
        <span className="text-2xl font-bold text-slate-900">SehatKosh</span>
      </Link>
      {children}
    </div>
  );
}
