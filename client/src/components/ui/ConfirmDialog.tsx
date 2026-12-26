import { useEffect, useState } from 'react';
import { LimitedTextarea } from './LimitedTextarea';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'success';
  withInput?: boolean;
  inputLabel?: string;
  inputPlaceholder?: string;
  inputRequired?: boolean;
  onConfirm: (inputValue?: string) => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  withInput = false,
  inputLabel = 'Remarks (Optional)',
  inputPlaceholder = 'Enter remarks...',
  inputRequired = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [inputVal, setInputVal] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setInputVal('');
      setSubmitting(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const btnTone =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700'
      : tone === 'success'
        ? 'bg-emerald-600 hover:bg-emerald-700'
        : 'bg-[#072b53] hover:bg-[#0a3a70]';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md p-5 space-y-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{message}</p>

        {withInput && (
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              {inputLabel}
            </label>
            <LimitedTextarea
              rows={2}
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              placeholder={inputPlaceholder}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-[#072b53]/20"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={submitting || (withInput && inputRequired && !inputVal.trim())}
            onClick={async () => {
              setSubmitting(true);
              try {
                await onConfirm(withInput ? inputVal.trim() || undefined : undefined);
              } finally {
                setSubmitting(false);
              }
            }}
            className={`px-4 py-2 rounded-lg text-white text-xs font-bold cursor-pointer disabled:opacity-60 ${btnTone}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
