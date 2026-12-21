// /set-password?t=... - the one-time link a new client gets after paying the first 50% (welcome email): shows who the
// link is for, lets them choose a password, signs them in and opens the registration form. No session needed.
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock } from 'lucide-react';
import { api } from '@/api/client';
import type { MeResponse } from '@/api/types';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { errorText, fieldErrors, fieldText } from '@/i18n/errors';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Form';
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher';
import { LogoMark, Wordmark } from '@/components/layout/Logo';

export function SetPasswordPage() {
  const { t, locale, setLocale } = useI18n();
  const { adopt } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('t') ?? '';
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!token) { setLinkError(t('error.LINK_EXPIRED')); return; }
    api.post<{ name: string; email: string; locale: string }>('/auth/password-link', { token })
      .then((r) => { setWho(r); if ((r.locale === 'ar' || r.locale === 'en') && r.locale !== locale) setLocale(r.locale); })
      .catch((err) => setLinkError(errorText(t, err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) { setFields({ confirm: 'mismatch' }); return; }
    setBusy(true); setError(null); setFields({});
    try {
      adopt(await api.post<MeResponse>('/auth/set-password', { token, password }));
      nav('/welcome', { replace: true });
    } catch (err) {
      setFields(fieldErrors(err));
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  if (!who && !linkError) return <div className="flex min-h-dvh items-center justify-center"><span className="size-6 animate-spin rounded-full border-2 border-zinc-300 border-t-brand-600" /></div>;
  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50">
      <div className="flex items-center justify-between px-5 pt-5 sm:px-8">
        <div className="flex items-center gap-2.5"><LogoMark className="size-9" /><Wordmark /></div>
        <LanguageSwitcher />
      </div>
      <div className="flex flex-1 items-center justify-center px-5 py-10">
        {linkError ? (
          <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-6 text-center">
            <h1 className="text-lg font-semibold text-zinc-900">{t('setPassword.badTitle')}</h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500">{linkError}</p>
            <Button className="mt-5" variant="secondary" onClick={() => nav('/login')}>{t('auth.login')}</Button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="w-full max-w-sm rounded-2xl border border-line bg-white p-6" noValidate>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{t('setPassword.title', { name: who!.name.split(/\s+/)[0] ?? '' })}</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-500">{t('setPassword.subtitle')}</p>
            <p className="mt-3 rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700" dir="ltr">{who!.email}</p>
            {error && <div role="alert" className="og-pop mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
            <div className="mt-5 space-y-4">
              <Field label={t('setPassword.password')} hint={t('setPassword.hint')} error={fieldText(t, fields.password)}>
                {(id) => (
                  <div className="relative">
                    <Lock className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                    <Input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} className="px-10 text-start" invalid={!!fields.password} required />
                    <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? t('auth.hidePassword') : t('auth.showPassword')} className="absolute end-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-zinc-400 hover:text-zinc-700">
                      {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                )}
              </Field>
              <Field label={t('setPassword.confirm')} error={fields.confirm ? t('setPassword.mismatch') : undefined}>
                {(id) => <Input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" dir="ltr" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="text-start" invalid={!!fields.confirm} required />}
              </Field>
            </div>
            <Button type="submit" size="lg" className="mt-6 w-full" loading={busy} disabled={!password || !confirm}>
              {t('setPassword.submit')}<ArrowRight className="size-4 rtl:rotate-180" />
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
