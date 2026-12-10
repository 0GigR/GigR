import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, Landmark, Loader2, Smartphone } from 'lucide-react'
import api, { extractError } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { useRail } from '@/lib/config'
import {
  fetchKoraBanks,
  fetchKoraMobileMoney,
  verifyKoraPayoutAccount,
  type KoraBank,
  type KoraMobileOperator,
} from '@/lib/kora'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function PayPalPayoutCard() {
  const user = useAuthStore((s) => s.user)
  const fetchUser = useAuthStore((s) => s.fetchUser)
  const { paypalEnv, feePercent } = useRail()
  const [email, setEmail] = useState(user?.paypal_email ?? '')
  const [saving, setSaving] = useState(false)

  const linked = !!user?.paypal_email
  const dirty = email.trim().toLowerCase() !== (user?.paypal_email ?? '').toLowerCase()
  const valid = EMAIL_RE.test(email.trim())

  const save = async () => {
    setSaving(true)
    try {
      await api.patch('/users/me', { paypal_email: email.trim() })
      await fetchUser()
      toast.success('PayPal account linked — you can now be paid through escrow.')
    } catch (err) {
      toast.error(extractError(err, 'Could not save your PayPal email'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 rounded-xl border border-blue-100 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/40 p-3">
        <Landmark className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
        <div className="text-sm text-blue-900 dark:text-blue-400">
          <p className="font-medium">Get paid through PayPal</p>
          <p className="text-xs text-blue-800/80 dark:text-blue-400">
            Clients pay into escrow held in PayPal. When they release it (or the review window ends)
            it's sent straight to the PayPal account below
            {feePercent > 0 ? ` — less Gigr's ${feePercent}% fee` : ''}.
          </p>
        </div>
      </div>

      <label className="block text-xs font-medium text-gray-600 dark:text-muted-foreground" htmlFor="paypal-email">
        PayPal account email
      </label>
      <div className="flex gap-2">
        <Input
          id="paypal-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button onClick={save} disabled={saving || !dirty || !valid}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
        </Button>
      </div>

      {linked && !dirty ? (
        <p className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" /> Payouts go to {user?.paypal_email}
        </p>
      ) : (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Add the PayPal email you want payouts sent to — clients can't fund your jobs until you do.
        </p>
      )}
      {paypalEnv === 'sandbox' && (
        <p className="text-[11px] text-gray-400">
          Sandbox mode: use a PayPal <em>sandbox</em> personal account email — no real money moves.
        </p>
      )}
    </div>
  )
}

function KoraPayoutCard() {
  const user = useAuthStore((s) => s.user)
  const fetchUser = useAuthStore((s) => s.fetchUser)
  const { feePercent } = useRail()

  const [payoutType, setPayoutType] = useState<'bank_account' | 'mobile_money'>(
    user?.kora_payout_type === 'mobile_money' ? 'mobile_money' : 'bank_account',
  )
  const [country, setCountry] = useState(user?.kora_bank_country ?? 'NG')
  const [bankCode, setBankCode] = useState(user?.kora_bank_code ?? '')
  const [accountNumber, setAccountNumber] = useState(user?.kora_account_number ?? '')
  const [mobileOperator, setMobileOperator] = useState(user?.kora_mobile_operator ?? '')
  const [mobileNumber, setMobileNumber] = useState(user?.kora_mobile_number ?? '')
  const [verifying, setVerifying] = useState(false)

  const { data: banks = [], error: banksError } = useQuery<KoraBank[]>({
    queryKey: ['kora-banks', country],
    queryFn: () => fetchKoraBanks(country),
    enabled: payoutType === 'bank_account',
    retry: false,
  })

  const { data: operators = [] } = useQuery<KoraMobileOperator[]>({
    queryKey: ['kora-mobile-money', country],
    queryFn: () => fetchKoraMobileMoney(country),
    enabled: payoutType === 'mobile_money',
    retry: false,
  })

  const currencyForCountry = country === 'GH' ? 'GHS' : country === 'KE' ? 'KES' : 'NGN'
  const selectedBank = banks.find((b) => b.code === bankCode)

  const canVerify =
    payoutType === 'bank_account'
      ? Boolean(bankCode.trim() && accountNumber.trim().length >= 8)
      : Boolean(mobileOperator.trim() && mobileNumber.trim().length >= 7)

  const verify = async () => {
    setVerifying(true)
    try {
      await verifyKoraPayoutAccount({
        payout_type: payoutType,
        bank_code: payoutType === 'bank_account' ? bankCode.trim() : undefined,
        bank_name: selectedBank?.name ?? user?.kora_bank_name ?? undefined,
        account_number: payoutType === 'bank_account' ? accountNumber.trim() : undefined,
        bank_country: country,
        currency: currencyForCountry,
        mobile_operator: payoutType === 'mobile_money' ? mobileOperator.trim() : undefined,
        mobile_number: payoutType === 'mobile_money' ? mobileNumber.trim() : undefined,
      })
      await fetchUser()
      toast.success('Payout account verified and saved.')
    } catch (err) {
      toast.error(extractError(err, 'Could not verify payout details'))
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 rounded-xl border border-blue-100 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/40 p-3">
        <Landmark className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
        <div className="text-sm text-blue-900 dark:text-blue-400">
          <p className="font-medium">Verified Bank / Mobile Money Payouts</p>
          <p className="text-xs text-blue-800/80 dark:text-blue-400">
            Verify once where you want to receive Kora payouts when clients release jobs
            {feePercent > 0 ? ` — less Gigr's ${feePercent}% fee` : ''}.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={payoutType === 'bank_account' ? 'default' : 'outline'}
          onClick={() => setPayoutType('bank_account')}
        >
          <Landmark className="w-3.5 h-3.5 mr-1.5" /> Bank Account
        </Button>
        <Button
          type="button"
          size="sm"
          variant={payoutType === 'mobile_money' ? 'default' : 'outline'}
          onClick={() => {
            setPayoutType('mobile_money')
            if (country === 'NG') setCountry('GH')
          }}
        >
          <Smartphone className="w-3.5 h-3.5 mr-1.5" /> Mobile Money
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-xs font-medium text-gray-600 dark:text-muted-foreground mb-1" htmlFor="kora-country">
            Country
          </label>
          <select
            id="kora-country"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="NG">Nigeria (NGN)</option>
            <option value="GH">Ghana (GHS)</option>
            <option value="KE">Kenya (KES)</option>
          </select>
        </div>

        {payoutType === 'bank_account' ? (
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-muted-foreground mb-1" htmlFor="kora-bank">
              Bank
            </label>
            {banks.length > 0 ? (
              <select
                id="kora-bank"
                value={bankCode}
                onChange={(e) => setBankCode(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Select bank</option>
                {banks.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id="kora-bank"
                placeholder="Bank code (e.g. 033)"
                value={bankCode}
                onChange={(e) => setBankCode(e.target.value)}
              />
            )}
          </div>
        ) : (
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-muted-foreground mb-1" htmlFor="kora-operator">
              Operator
            </label>
            {operators.length > 0 ? (
              <select
                id="kora-operator"
                value={mobileOperator}
                onChange={(e) => setMobileOperator(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Select operator</option>
                {operators.map((op) => (
                  <option key={op.slug} value={op.slug}>
                    {op.name}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id="kora-operator"
                placeholder="Operator slug (e.g. mtn)"
                value={mobileOperator}
                onChange={(e) => setMobileOperator(e.target.value)}
              />
            )}
          </div>
        )}
      </div>

      <div className="flex gap-2">
        {payoutType === 'bank_account' ? (
          <Input
            placeholder="10-digit account number"
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
          />
        ) : (
          <Input
            placeholder="Mobile money phone number"
            value={mobileNumber}
            onChange={(e) => setMobileNumber(e.target.value)}
          />
        )}
        <Button type="button" onClick={verify} disabled={verifying || !canVerify}>
          {verifying ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Verify & Save'}
        </Button>
      </div>

      {banksError && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {extractError(banksError, 'Live bank directory unavailable — enter your bank code manually.')}
        </p>
      )}

      {user?.kora_payout_verified && user.kora_account_name ? (
        <p className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          Verified for payouts: {user.kora_account_name}
          {user.kora_bank_name ? ` (${user.kora_bank_name})` : ''}
        </p>
      ) : (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Verify your payout details before completion so payouts can be disbursed immediately.
        </p>
      )}
    </div>
  )
}

export function PayoutAccountCard() {
  const { isPayPal, isKora } = useRail()
  if (isKora) return <KoraPayoutCard />
  if (isPayPal) return <PayPalPayoutCard />
  return null
}
