import { formatMessage, formatPaise, type Locale } from '@arena/shared';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ActionForm } from '@/components/admin/action-form';
import { TextField } from '@/components/admin/fields';
import { SiteHeader } from '@/components/site-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getCurrentProfile } from '@/lib/auth';
import { getSettingInt, getWalletBalance } from '@/lib/booking';
import { getVenue } from '@/lib/catalogue';
import { formatDate } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { createClient } from '@/lib/supabase/server';
import { applyReferralCode } from '@/lib/wallet-actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.wallet.metaTitle };
}

export default async function WalletPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-6">
        <h1 className="text-2xl">{messages.wallet.title}</h1>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <Wallet locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

/** README §11.1 "Wallet and offers": balance, history and the referral code. */
async function Wallet({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.wallet;
  const profile = await getCurrentProfile();
  if (!profile) redirect(loginPathFor(locale, localizedPath(locale, '/wallet')));

  const supabase = await createClient();
  const [balance, reward, venue, me, history] = await Promise.all([
    getWalletBalance(),
    getSettingInt('referral.reward_paise'),
    getVenue(),
    supabase.from('profiles').select('referral_code, referred_by').eq('id', profile.id).single(),
    supabase
      .from('wallet_transactions')
      .select('id, amount_paise, reason, created_at')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);
  if (me.error) throw me.error;
  if (history.error) throw history.error;
  const code = me.data.referral_code;
  const rewardLabel = formatPaise(reward, locale);
  const shareText = formatMessage(t.shareText, { code, amount: rewardLabel });

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardDescription>{t.balance}</CardDescription>
          <CardTitle className="text-3xl tabular-nums">{formatPaise(balance, locale)}</CardTitle>
        </CardHeader>
      </Card>

      {reward > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t.referralTitle}</CardTitle>
            <CardDescription>
              {formatMessage(t.referralBody, { amount: rewardLabel })}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <p className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-muted-foreground">{t.yourCode}</span>
              <span className="font-heading text-2xl tracking-widest">{code}</span>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md border px-3 py-1 text-sm font-medium hover:border-primary"
              >
                {t.share}
              </a>
            </p>
            {me.data.referred_by ? (
              <p className="text-sm text-muted-foreground">{t.referredAlready}</p>
            ) : (
              <div className="grid gap-2">
                <p className="text-sm font-medium">{t.haveCode}</p>
                <ActionForm
                  action={applyReferralCode}
                  submitLabel={t.applyCode}
                  savedLabel={t.codeApplied}
                  errors={messages.errors}
                >
                  <TextField label={t.friendCode} name="code" className="w-40" />
                </ActionForm>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <section className="grid gap-2">
        <h2 className="text-lg">{t.history}</h2>
        {history.data.length === 0 ? (
          <p className="text-muted-foreground">{t.none}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {history.data.map((tx) => (
              <li key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="block font-medium">
                    {t.reasons[tx.reason as keyof typeof t.reasons] ?? tx.reason}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatDate(new Date(tx.created_at), locale, venue.timezone)}
                  </span>
                </span>
                <span
                  className={
                    tx.amount_paise > 0
                      ? 'font-semibold tabular-nums'
                      : 'tabular-nums text-muted-foreground'
                  }
                >
                  {tx.amount_paise > 0 ? '+' : '−'}
                  {formatPaise(Math.abs(tx.amount_paise), locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
