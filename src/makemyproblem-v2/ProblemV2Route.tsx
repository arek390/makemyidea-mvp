import { ProblemV2Page } from './ProblemV2Page'
import './ProblemV2.css'

type LandingLang = 'en' | 'pl' | 'de'

const MAKE_MY_PROBLEM_LANDING_LANGUAGE_STORAGE_KEY = 'makemyproblem-landing-language'

const isLandingLang = (value: string | null): value is LandingLang =>
  value === 'en' || value === 'pl' || value === 'de'

const resolveLandingLang = (uiLanguage: string): LandingLang => {
  if (typeof window !== 'undefined') {
    const savedLandingLang = window.localStorage.getItem(MAKE_MY_PROBLEM_LANDING_LANGUAGE_STORAGE_KEY)
    if (isLandingLang(savedLandingLang)) return savedLandingLang
  }
  return uiLanguage === 'Polish' ? 'pl' : 'en'
}

const resolveNav = (lang: LandingLang) => {
  if (lang === 'pl') {
    return {
      home: 'Start',
      howItWorks: 'Jak to działa',
      examples: 'Przykłady',
      pricing: 'Cennik',
      about: 'O nas',
    }
  }
  if (lang === 'de') {
    return {
      home: 'Start',
      howItWorks: 'So funktioniert es',
      examples: 'Beispiele',
      pricing: 'Preise',
      about: 'Über uns',
    }
  }
  return {
    home: 'Home',
    howItWorks: 'How It Works',
    examples: 'Examples',
    pricing: 'Pricing',
    about: 'About',
  }
}


export type ProblemV2RouteProps = {
  uiLanguage: string
  isAuthed: boolean
  isAdmin: boolean
  authDisabled: boolean
  missingSupabaseEnvMessage: string
  publicLoginHref: string
  onAdminClick: () => void
  onLogout: () => void
  aiSupportEnabled: boolean
  getAccessToken: () => Promise<string>
  copy: { landingLoginCta: string; adminNavLabel: string; auth: { logout: string } }
  welcome: string
  hint: string
}

export function ProblemV2Route(props: ProblemV2RouteProps) {
  const { copy, uiLanguage, isAuthed, isAdmin, authDisabled, missingSupabaseEnvMessage,
    publicLoginHref, onAdminClick, onLogout, aiSupportEnabled, getAccessToken, welcome, hint } = props
  const landingLang = resolveLandingLang(uiLanguage)
  const nav = resolveNav(landingLang)
  return <div className="app pv2-shell" data-testid="public-engine-preview">
      <header className="pv2-site-header" aria-label="Primary navigation">
        <div className="pv2-site-header__inner">
          <a className="pv2-site-header__logo-link" href={`/${landingLang}`} aria-label="MakeMyProblem.Work home">
            <img
              className="pv2-site-header__logo"
              src="/logo/logo_makemyproblemwork_transp.png"
              alt="MakeMyProblem.Work"
            />
          </a>
          <input className="pv2-site-header__toggle" id="pv2-site-header-menu-toggle" type="checkbox" />
          <label
            className="pv2-site-header__toggle-button"
            htmlFor="pv2-site-header-menu-toggle"
            aria-label="Open menu"
          >
            <span />
          </label>
          <nav className="pv2-site-header__menu" aria-label="Primary menu">
            <a className="pv2-site-header__link" href={`/${landingLang}#home`}>{nav.home}</a>
            <a className="pv2-site-header__link" href={`/${landingLang}#how-it-works`}>{nav.howItWorks}</a>
            <a className="pv2-site-header__link" href={`/${landingLang}#examples`}>{nav.examples}</a>
            <a className="pv2-site-header__link" href={`/${landingLang}#pricing`}>{nav.pricing}</a>
            <a className="pv2-site-header__link" href="https://www.aremai.tech">{nav.about}</a>
            {!isAuthed ? (
              <a className="pv2-site-header__login" href={publicLoginHref || '/login?returnTo=%2Fengine_2'}>
                {copy.landingLoginCta}
              </a>
            ) : (
              <>
                {isAdmin && (
                  <button className="pv2-site-header__link pv2-site-header__button" type="button" onClick={onAdminClick}>
                    {copy.adminNavLabel}
                  </button>
                )}
                <button className="pv2-site-header__login pv2-site-header__button" type="button" onClick={onLogout}>
                  {copy.auth.logout}
                </button>
              </>
            )}
          </nav>
        </div>
      </header>
      {authDisabled && (
        <div className="engine-error engine-public-notice" role="status">
          {missingSupabaseEnvMessage}
        </div>
      )}
      <ProblemV2Page language={uiLanguage === 'Polish' ? 'pl' : 'en'} welcome={welcome} hint={hint}
        aiSupportEnabled={aiSupportEnabled} getAccessToken={getAccessToken} />
    </div>
}
