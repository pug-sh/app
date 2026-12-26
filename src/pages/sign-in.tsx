import { zodResolver } from '@hookform/resolvers/zod'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Eye, EyeOff, Loader2, Lock, Mail, MailCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useLocation } from 'wouter'
import { z } from 'zod'
import { trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import {
  type AuthProviderConfig,
  AuthProviderType,
  type DiscoverSignInResponse,
} from '@/api/genproto/public/auth/v1/auth_pb'
import {
  type AuthResult,
  authConfigAtom,
  demoEnabledAtom,
  discoverSignInAtom,
  reloadAuthConfigAtom,
  requestMagicLinkAtom,
  signInAtom,
} from '@/auth/auth.atoms'
import { AuthStatus } from '@/auth/auth-status'
import { type OIDCSignInOptions, oidcStartError, providerKey, startOIDCSignIn } from '@/auth/oidc'
import { OIDCSignInButton } from '@/auth/oidc-sign-in-button'
import { type SavedAccountRowsHandle, savedAccountKey } from '@/auth/saved-account-rows'
import { forgetSavedAccountAtom, type SavedAccount, savedAccountsAtom } from '@/auth/saved-accounts'
import { SavedAccountsScreen } from '@/auth/saved-accounts-screen'
import { ssoBlockAtom } from '@/auth/sso-required'
import { SSORequiredScreen } from '@/auth/sso-required-screen'
import { useTurnstile } from '@/auth/use-turnstile'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { EMAIL_PATTERN } from '@/lib/email'
import { formatChoice } from '@/lib/intl'
import { i18n } from '@/lib/language'

const authSchema = () =>
  z.object({
    email: z.string().min(1, t`Email is required`).regex(EMAIL_PATTERN, t`Invalid email address`),
    password: z.string().min(1, t`Password is required`).min(6, t`Password must be at least 6 characters`),
  })

type AuthFormData = z.infer<ReturnType<typeof authSchema>>

const controlHeight = 'h-10'

const MODE_COPY = {
  link: {
    title: msg`Sign in to Pug`,
    blurb: msg`We'll email you a secure link to sign in or create your account.`,
    submit: msg`Continue`,
    toggle: msg`Sign in with password`,
  },
  password: {
    title: msg`Sign in with password`,
    blurb: msg`For accounts with a password. New to Pug? Sign up with an email link.`,
    submit: msg`Sign in`,
    toggle: msg`Email me a sign-in link instead`,
  },
}

type SSOStep = { email: string; domain: string; providers: AuthProviderConfig[]; requireSso: boolean }

const SignIn = () => {
  const signIn = useSetAtom(signInAtom)
  const requestMagicLink = useSetAtom(requestMagicLinkAtom)
  const discoverSignIn = useSetAtom(discoverSignInAtom)
  const authConfig = useAtomValue(authConfigAtom)
  const reloadAuthConfig = useSetAtom(reloadAuthConfigAtom)
  const demoEnabled = useAtomValue(demoEnabledAtom)
  const [, navigate] = useLocation()
  // Magic link is the primary path: the backend creates the account on first use,
  // so it covers both returning and brand-new users. Password sign-in is opt-in for
  // people who set a password via the in-app SetPassword flow.
  const [mode, setMode] = useState<'link' | 'password'>('link')
  const [error, setError] = useState('')
  // One in-flight action at a time: an email method or a sign-in button's key, so every button shares the gate.
  const [pending, setPending] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  // Doubles as the "link sent" flag; a separate boolean lets sent-with-no-email be represented.
  const [magicLinkEmail, setMagicLinkEmail] = useState('')
  // Also set by the transport when a session refresh is refused for the same reason.
  const [ssoBlock, setSSOBlock] = useAtom(ssoBlockAtom)
  const [ssoStep, setSSOStep] = useState<SSOStep | null>(null)
  const [config, setConfig] = useState(authConfig)
  const accounts = useAtomValue(savedAccountsAtom)
  const forget = useSetAtom(forgetSavedAccountAtom)
  // The saved accounts lead while there are any, until the person asks for the form.
  const [view, setView] = useState<'saved' | 'form'>('saved')
  // "Check your inbox" outranks them, as it does the form.
  const savedViewShown = !magicLinkEmail && accounts.length > 0 && view === 'saved'
  // A control that had focus can go with its view or its row, so whatever removed it names what takes focus next:
  // a field, a saved row by its index, the heading of a screen that took the form's place, or the SSO step's first
  // button. The page opens on the SSO screen when a refresh is refused mid-session, and whatever had focus went with
  // the app.
  const [focusNext, setFocusNext] = useState<'email' | 'password' | 'title' | 'step' | number | null>(() =>
    ssoBlock ? 'title' : null,
  )
  const savedRows = useRef<SavedAccountRowsHandle>(null)
  const statusTitle = useRef<HTMLHeadingElement>(null)
  const stepButtons = useRef<HTMLDivElement>(null)

  const oidcProviders = config?.providers.filter(provider => provider.type === AuthProviderType.OIDC) ?? []
  const siteKey = config?.turnstileSiteKey ?? ''
  const turnstile = useTurnstile(siteKey)

  // A provider redirect leaves the page with `pending` set; bfcache restores it that way on Back,
  // which would leave every control disabled.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null)
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  const authForm = useForm<AuthFormData>({
    resolver: zodResolver(authSchema()),
    defaultValues: { email: '', password: '' },
  })

  // Runs after the commit that mounted the target, so it's there to focus.
  useEffect(() => {
    if (focusNext === null) return
    // The step's buttons stay disabled until the request that brought them ends, and a disabled button can't take
    // focus.
    if (focusNext === 'step' && pending !== null) return
    if (typeof focusNext === 'number') savedRows.current?.focusRow(focusNext)
    else if (focusNext === 'title') statusTitle.current?.focus()
    else if (focusNext !== 'step') authForm.setFocus(focusNext)
    // Only focus that was dropped: Enter in the field leaves it there, and the field stays.
    else if (document.activeElement === document.body) stepButtons.current?.querySelector('button')?.focus()
    setFocusNext(null)
  }, [focusNext, authForm, pending])

  // Derived from the current email, so editing it hides the step.
  const step = mode === 'link' && ssoStep?.email === authForm.watch('email') ? ssoStep : null

  const withProviders = (message: string) => {
    const providers = step?.providers ?? oidcProviders
    if (providers.length === 0) return message
    const names = formatChoice(providers.map(provider => provider.displayName))
    return t`${message} You can still continue with ${names}.`
  }

  const verify = async () => {
    const token = await turnstile.take()
    if (token === null) {
      setError(withProviders(t`Verification didn't complete. Try again, or reload the page.`))
    }
    return token
  }

  const showFailure = async (result: Extract<AuthResult, { ok: false }>) => {
    // The key may have been set or rotated since this page loaded, or the first config fetch failed.
    if (result.turnstile === 'failed') {
      const reloaded = await reloadAuthConfig()
      if (reloaded) setConfig(reloaded)
    }
    setError(result.turnstile === 'unavailable' ? withProviders(result.error) : result.error)
  }

  // Password sign-in. handleSubmit runs the full schema (email + password) first.
  const submitPassword = async (data: AuthFormData) => {
    setError('')
    setPending('password')
    try {
      const turnstileToken = await verify()
      if (turnstileToken === null) return
      const result = await signIn({ ...data, turnstileToken })
      if (result.ok) return
      if (result.ssoRequired) {
        setSSOBlock({ detail: result.ssoRequired, email: data.email })
        setFocusNext('title')
      } else {
        await showFailure(result)
      }
    } catch (err) {
      console.error('sign-in submit failed', err)
      reportError(err)
      setError(t`Something went wrong. Please try again.`)
    } finally {
      setPending(null)
    }
  }

  // The email actions only need the email. Validate that field alone so an empty
  // password (link mode never renders one) can't block the request. key is what spins:
  // Continue, or the saved row that started it.
  const withEmail = async (action: (email: string) => Promise<void>, key = 'link') => {
    setError('')
    authForm.clearErrors('password')
    const valid = await authForm.trigger('email')
    if (!valid) {
      // A saved row's address can fail too, and only the form shows why.
      if (savedViewShown) {
        setView('form')
        setFocusNext('email')
      }
      return
    }
    setPending(key)
    try {
      await action(authForm.getValues('email'))
    } catch (err) {
      console.error('email sign-in failed', err)
      reportError(err)
      setError(t`Something went wrong. Please try again.`)
    } finally {
      setPending(null)
    }
  }

  const sendLink = async (email: string) => {
    const turnstileToken = await verify()
    if (turnstileToken === null || authForm.getValues('email') !== email) return
    const res = await requestMagicLink({ email, turnstileToken })
    // The inbox, or the SSO screen, takes the place of the control that asked for the link.
    if (res.ok) {
      setMagicLinkEmail(email)
      setFocusNext('title')
    } else if (res.ssoRequired) {
      setSSOBlock({ detail: res.ssoRequired, email })
      setFocusNext('title')
    } else {
      await showFailure(res)
    }
  }

  // Only a connection or Require SSO skips the link, not Google listed for a domain like gmail.com.
  const followDiscovery = async (email: string, discovery: DiscoverSignInResponse | null) => {
    const providers = discovery?.providers.filter(provider => provider.type === AuthProviderType.OIDC) ?? []
    const viaSSO = discovery?.requireSso || providers.some(provider => provider.connectionId)
    if (discovery && providers.length > 0 && viaSSO) {
      setSSOStep({ email, domain: discovery.domain, providers, requireSso: discovery.requireSso })
      setView('form')
      // The step's first button is the next thing to press, from Continue or from a saved row. Either one is gone by
      // then: Chrome drops focus from Continue while the request has it disabled, and every browser when the step
      // takes its place or the form takes the saved view's.
      setFocusNext('step')
      return
    }
    await sendLink(email)
  }

  const continueWithEmail = async (email: string) => {
    const discovery = await discoverSignIn({ email })
    if (authForm.getValues('email') !== email) return
    await followDiscovery(email, discovery)
  }

  // Saved accounts. A row repeats how its account last signed in.

  // The redirect leaves the page, so this returns only when it couldn't start.
  const redirectToProvider = async (provider: AuthProviderConfig, options: OIDCSignInOptions) => {
    try {
      await startOIDCSignIn(provider, options)
    } catch (error) {
      console.error('OIDC sign-in redirect failed', error)
      setPending(null)
      setError(oidcStartError(provider, error))
    }
  }

  // DiscoverSignIn finds the connection again, as for a typed address. One that's gone takes the email path.
  const continueWithConnection = async (email: string, connectionId: string) => {
    const discovery = await discoverSignIn({ email })
    if (authForm.getValues('email') !== email) return
    const connection = discovery?.providers.find(
      provider => provider.type === AuthProviderType.OIDC && provider.connectionId === connectionId,
    )
    if (discovery && connection) {
      await redirectToProvider(connection, { loginHint: email, domain: discovery.domain })
      return
    }
    await followDiscovery(email, discovery)
  }

  const continueWithSavedAccount = (account: SavedAccount) => {
    trackFeature({ featureId: 'saved_account_sign_in', featureName: 'Sign in with a saved account' })
    setError('')
    const key = savedAccountKey(account)
    // No domain, so a gmail.com address never gets Google's hd.
    const provider = oidcProviders.find(candidate => candidate.id === account.providerId)
    if (provider) {
      setPending(key)
      void redirectToProvider(provider, { loginHint: account.email })
      return
    }

    // Every other path reads the address from the form, and its guards compare the two. The form holds this account
    // and nothing else, so a password typed for another address isn't sent with this one.
    authForm.reset()
    authForm.setValue('email', account.email)
    setMode(account.method === 'password' ? 'password' : 'link')
    const { connectionId } = account
    if (account.method === 'password') {
      setView('form')
      setFocusNext('password')
    } else if (account.method === 'magic_link') {
      void withEmail(continueWithEmail, key)
    } else if (connectionId) {
      void withEmail(email => continueWithConnection(email, connectionId), key)
    } else {
      // A provider the config doesn't list, removed or not loaded: the form, with the address in it.
      setView('form')
      setFocusNext('email')
    }
  }

  const showSavedAccounts = () => {
    setView('saved')
    setSSOStep(null)
    setError('')
    setMode('link')
    authForm.clearErrors()
    setFocusNext(0)
  }

  // The page as it is with nothing saved: an empty form, whatever a row or the person filled in before.
  const signInWithAnotherAccount = () => {
    authForm.reset()
    setError('')
    setView('form')
    setFocusNext('email')
  }

  const forgetAccount = (account: SavedAccount) => {
    const index = accounts.indexOf(account)
    forget(account.customerId)
    // On a shared computer that's the point: the form a row filled in, and any error it left, go with it.
    authForm.reset()
    setError('')
    // Its × had focus: the row now in its place takes it, or the one above, or the email field if none are left.
    setFocusNext(accounts.length > 1 ? Math.min(index, accounts.length - 2) : 'email')
  }

  const toggleMode = () => {
    setMode(m => (m === 'link' ? 'password' : 'link'))
    setError('')
    authForm.clearErrors()
  }

  const authBusy = pending !== null
  const copy = MODE_COPY[mode]

  if (ssoBlock) {
    const domain = <span translate="no">{ssoBlock.detail.domain}</span>
    let description = <Trans>Passwords and email links are turned off for {domain}.</Trans>
    if (ssoBlock.sessionEnded) description = <Trans>SSO is now required for {domain}. Sign in again to continue.</Trans>
    return (
      <SSORequiredScreen
        detail={ssoBlock.detail}
        email={ssoBlock.email}
        description={description}
        titleRef={statusTitle}
        // Like the inbox's, it asks for another address, and the saved view has no field for one.
        onUseDifferentEmail={() => {
          setSSOBlock(null)
          setView('form')
          setFocusNext('email')
        }}
      />
    )
  }

  const demoLink = demoEnabled && (
    <div className="mt-3 text-center">
      <button
        type="button"
        onClick={() => navigate('/demo')}
        disabled={authBusy}
        className="text-xs font-medium text-link underline-offset-4 hover:underline disabled:opacity-50"
      >
        <Trans>Explore the live demo →</Trans>
      </button>
    </div>
  )

  if (savedViewShown) {
    return (
      <SavedAccountsScreen
        title={i18n._(MODE_COPY.link.title)}
        rowsRef={savedRows}
        accounts={accounts}
        providers={oidcProviders}
        pending={pending}
        error={error}
        turnstileRef={siteKey ? turnstile.ref : undefined}
        footer={demoLink}
        onUse={continueWithSavedAccount}
        onForget={forgetAccount}
        onAnotherAccount={signInWithAnotherAccount}
      />
    )
  }

  const sentTo = (
    <span translate="no" className="font-medium wrap-break-word text-foreground">
      {magicLinkEmail}
    </span>
  )
  const stepDomain = <span translate="no">{step?.domain}</span>

  return (
    <>
      {magicLinkEmail ? (
        // Click autocapture sends the clicked element's innerText, and the auth canvas sits outside
        // the <main> marker that blanks it. This screen is the only one on it rendering a real email.
        <div data-pug-no-capture>
          <AuthStatus
            icon={MailCheck}
            title={t`Check your inbox`}
            titleRef={statusTitle}
            description={
              <Trans>We sent a sign-in link to {sentTo}. Click it to continue. It expires in 15 minutes.</Trans>
            }
          >
            <button
              type="button"
              className="mt-6 text-sm font-medium text-link underline-offset-4 hover:underline"
              onClick={() => {
                setMagicLinkEmail('')
                setError('')
                setView('form')
                setFocusNext('email')
              }}
            >
              <Trans>Use a different email</Trans>
            </button>
          </AuthStatus>
        </div>
      ) : (
        // Click autocapture would send the SSO step's text or an error, either of which can name a connection.
        <div data-pug-no-capture={step || error ? '' : undefined}>
          <h1 className="text-center text-3xl tracking-tight">{i18n._(copy.title)}</h1>
          <p className="mt-2 mb-6 text-center text-sm text-muted-foreground">
            {step ? <Trans>{stepDomain} accounts sign in through SSO.</Trans> : i18n._(copy.blurb)}
          </p>

          {oidcProviders.length > 0 && (
            <>
              <div className="space-y-2">
                {oidcProviders.map(provider => (
                  <OIDCSignInButton
                    key={providerKey(provider)}
                    provider={provider}
                    disabled={authBusy}
                    loading={pending === providerKey(provider)}
                    onBegin={() => {
                      setError('')
                      setPending(providerKey(provider))
                    }}
                    onError={message => {
                      setPending(null)
                      setError(message)
                    }}
                  />
                ))}
              </div>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">
                  <Trans>or continue with email</Trans>
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>
            </>
          )}

          <form
            onSubmit={e => {
              e.preventDefault()
              if (mode === 'password') {
                authForm.handleSubmit(submitPassword)()
              } else {
                withEmail(continueWithEmail)
              }
            }}
            className="space-y-4"
          >
            <Field data-invalid={!!authForm.formState.errors.email}>
              <FieldLabel htmlFor="email">
                <Trans>Email</Trans>
              </FieldLabel>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-faint"
                  aria-hidden
                />
                <Input
                  {...authForm.register('email')}
                  id="email"
                  type="email"
                  // oxlint-disable-next-line pug/no-bare-text -- an example address
                  placeholder="you@company.com"
                  translate="no"
                  className={`${controlHeight} pl-9`}
                  aria-invalid={!!authForm.formState.errors.email}
                  autoComplete="email"
                />
              </div>
              {authForm.formState.errors.email && <FieldError errors={[authForm.formState.errors.email]} />}
            </Field>

            {mode === 'password' && (
              <Field data-invalid={!!authForm.formState.errors.password}>
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="password">
                    <Trans>Password</Trans>
                  </FieldLabel>
                  <button
                    type="button"
                    onClick={() => withEmail(sendLink)}
                    disabled={authBusy}
                    className="text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                  >
                    <Trans>Forgot?</Trans>
                  </button>
                </div>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-faint"
                    aria-hidden
                  />
                  <Input
                    {...authForm.register('password')}
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    className={`${controlHeight} pr-9 pl-9`}
                    aria-invalid={!!authForm.formState.errors.password}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={showPassword ? t`Hide password` : t`Show password`}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden />
                    )}
                  </button>
                </div>
                {authForm.formState.errors.password && <FieldError errors={[authForm.formState.errors.password]} />}
              </Field>
            )}

            {/* Empty until Cloudflare wants a click, so it adds no gap. */}
            {siteKey && <div ref={turnstile.ref} />}

            {error && <p className="rounded-md bg-destructive/5 px-3 py-2 text-sm text-negative">{error}</p>}

            {step ? (
              <div ref={stepButtons} className="space-y-2">
                {step.providers.map(provider => {
                  // Its own key, so a provider also listed above doesn't spin both buttons.
                  const key = `step:${providerKey(provider)}`
                  return (
                    <OIDCSignInButton
                      key={key}
                      provider={provider}
                      options={{ loginHint: step.email, domain: step.domain }}
                      disabled={authBusy}
                      loading={pending === key}
                      onBegin={() => {
                        setError('')
                        setPending(key)
                      }}
                      onError={message => {
                        setPending(null)
                        setError(message)
                      }}
                    />
                  )
                })}
              </div>
            ) : (
              <Button type="submit" className={`${controlHeight} w-full`} disabled={authBusy}>
                {pending === mode && <Loader2 className="animate-spin" />}
                {i18n._(copy.submit)}
              </Button>
            )}
          </form>

          {!step?.requireSso && (
            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={step ? () => withEmail(sendLink) : toggleMode}
                disabled={authBusy}
                className="text-sm font-medium text-link underline-offset-4 hover:underline disabled:opacity-50"
              >
                {step ? t`Email me a link instead` : i18n._(copy.toggle)}
              </button>
            </div>
          )}

          {/* Outside the toggle's block, so a step that hides the toggle still has a way back. */}
          {accounts.length > 0 && (
            <div className={`${step?.requireSso ? 'mt-6' : 'mt-3'} text-center`}>
              <button
                type="button"
                onClick={showSavedAccounts}
                disabled={authBusy}
                className="text-sm font-medium text-link underline-offset-4 hover:underline disabled:opacity-50"
              >
                <Trans>Use a saved account</Trans>
              </button>
            </div>
          )}

          {demoLink}
        </div>
      )}
    </>
  )
}

export default SignIn
