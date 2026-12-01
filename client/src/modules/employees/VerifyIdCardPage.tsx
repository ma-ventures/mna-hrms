import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Mail,
  Phone,
  ShieldAlert,
  XCircle,
} from 'lucide-react';

interface VerifiedEmployee {
  employeeCode: string;
  name: string;
  designation: string;
  department: string | null;
  email: string | null;
  phone: string | null;
  profileImage: string | null;
  joiningDate: string;
  isActive: boolean;
  status: string;
}

export function VerifyIdCardPage() {
  const { employeeCode } = useParams<{ employeeCode: string }>();
  const [data, setData] = useState<VerifiedEmployee | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!employeeCode) {
      setError('Invalid employee ID.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const baseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';
    fetch(`${baseUrl}/employees/verify-id/${encodeURIComponent(employeeCode)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Not found');
        return (await res.json()) as VerifiedEmployee;
      })
      .then((res) => {
        if (!active) return;
        setData(res);
      })
      .catch(() => {
        if (!active) return;
        setError('Employee ID card not found or could not be verified.');
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [employeeCode]);

  const initials = (data?.name || 'MA')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xl overflow-hidden">
        <div className="bg-[#072b53] px-6 py-5 text-white flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
              Mark Anthony Ventures
            </div>
            <h1 className="text-lg font-bold tracking-tight mt-0.5">
              Employee ID Verification
            </h1>
          </div>
          <BadgeCheck className="w-7 h-7 text-amber-400 shrink-0" />
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Verifying employee ID...
          </div>
        ) : error || !data ? (
          <div className="p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="text-base font-bold text-slate-900 dark:text-white">
              Verification Failed
            </div>
            <p className="text-xs text-slate-500">{error || 'Record not found.'}</p>
          </div>
        ) : (
          <div className="p-6 space-y-5">
            {/* Live Active / Inactive Status Banner */}
            <div
              className={`rounded-xl px-4 py-3 border flex items-center gap-3 ${
                data.isActive
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
              }`}
            >
              {data.isActive ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-5 h-5 text-rose-600 shrink-0" />
              )}
              <div>
                <div className="text-xs font-bold uppercase tracking-wider">
                  {data.isActive ? 'Active Employee' : 'Inactive / Former Employee'}
                </div>
                <div className="text-[11px] opacity-85">
                  {data.isActive
                    ? 'This ID card is currently valid and active.'
                    : 'This employee is no longer active in the organization.'}
                </div>
              </div>
            </div>

            {/* Profile Header */}
            <div className="flex items-center gap-4">
              {data.profileImage ? (
                <img
                  src={data.profileImage}
                  alt={data.name}
                  className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-[#072b53] text-amber-300 font-bold text-lg flex items-center justify-center shrink-0">
                  {initials}
                </div>
              )}
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                  {data.name}
                </h2>
                <div className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                  {data.employeeCode}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{data.designation}</span>
                </div>
              </div>
            </div>

            {/* Details */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              {data.department && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" />
                    Department
                  </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {data.department}
                  </span>
                </div>
              )}
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  Joined
                </span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {new Date(data.joiningDate).toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </div>
              {data.email && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5" />
                    Email
                  </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {data.email}
                  </span>
                </div>
              )}
              {data.phone && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5" />
                    Phone
                  </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {data.phone}
                  </span>
                </div>
              )}
            </div>

            <p className="text-[11px] text-center text-slate-400">
              Verified live on {new Date().toLocaleString('en-IN')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
