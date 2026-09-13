import type { SiteId } from './siteConfig.js'
import { siteConfigs } from './siteConfig.js'
import { makeMyProblemHomePages } from './makemyproblem/landing.js'
import { makeMyProblemUseCasePages } from './makemyproblem/useCasePages.js'
import { blogArticleSeo, blogArticleSlugs, type BlogId } from '../content/blogMetadata.js'

type PublicPageBase = {
  siteId: SiteId
  pathname: string
  lang?: 'en' | 'pl' | 'de'
  title: string
  description: string
  indexable?: boolean
  alternateLinks?: readonly {
    hreflang: 'en' | 'pl' | 'de' | 'x-default'
    href: string
  }[]
  cta: {
    label: string
    href: '/engine' | '/engine_2'
  }
}

export type BasicPublicPageDefinition = PublicPageBase & {
  heading: string
  body: string[]
}

export type HtmlPublicPageDefinition = PublicPageBase & {
  bodyHtml: string
  styles: string
}

export type PublicPageDefinition = BasicPublicPageDefinition | HtmlPublicPageDefinition

const makeMyIdeaAlternateLinks = [
  { hreflang: 'en', href: `${siteConfigs.makeMyIdea.canonicalUrl}/en` },
  { hreflang: 'pl', href: `${siteConfigs.makeMyIdea.canonicalUrl}/pl` },
  { hreflang: 'de', href: `${siteConfigs.makeMyIdea.canonicalUrl}/de` },
  { hreflang: 'x-default', href: `${siteConfigs.makeMyIdea.canonicalUrl}/en` },
] as const

const makeMyIdeaBlogCta = {
  label: 'Open Engine 1',
  href: siteConfigs.makeMyIdea.primaryAppRoute,
} as const

const makeMyIdeaBlogArticleAlternateLinks = (blogId: BlogId) =>
  [
    {
      hreflang: 'en',
      href: `${siteConfigs.makeMyIdea.canonicalUrl}/blog/${blogArticleSlugs.English[blogId]}`,
    },
    {
      hreflang: 'pl',
      href: `${siteConfigs.makeMyIdea.canonicalUrl}/blog/${blogArticleSlugs.Polish[blogId]}`,
    },
  ] as const

const makeMyIdeaBlogPages: readonly PublicPageDefinition[] = [
  {
    siteId: siteConfigs.makeMyIdea.id,
    pathname: '/blog',
    lang: 'en',
    title: 'MakeMyIdea.Work Blog - Better questions, clearer action plans',
    description:
      'Articles about using facilitation and AI to turn uncertain product ideas, customer needs and technical constraints into clearer action plans.',
    indexable: true,
    heading: 'MakeMyIdea.Work Blog',
    body: [
      'Articles about practical ways to move from uncertainty to clearer decisions and action plans.',
    ],
    cta: makeMyIdeaBlogCta,
  },
  ...blogArticleSeo.map((article): PublicPageDefinition => ({
    siteId: siteConfigs.makeMyIdea.id,
    pathname: `/blog/${article.slug}`,
    lang: article.lang,
    title: `${article.title} | MakeMyIdea.Work`,
    description: article.description,
    indexable: true,
    alternateLinks: makeMyIdeaBlogArticleAlternateLinks(article.id),
    heading: article.title,
    body: [article.description],
    cta: makeMyIdeaBlogCta,
  })),
] as const

export const publicPages: readonly PublicPageDefinition[] = [
  {
    siteId: siteConfigs.makeMyIdea.id,
    pathname: '/en',
    lang: 'en',
    title: 'MakeMyIdea.Work - Develop stronger product ideas',
    description:
      'MakeMyIdea.Work helps you shape product ideas into clearer scenarios, questions, decisions and action plans.',
    alternateLinks: makeMyIdeaAlternateLinks,
    heading: 'Develop stronger product ideas with MakeMyIdea.Work',
    body: [
      'Use a structured Engine 1 workspace to describe an idea, explore missing context and turn early thinking into a clearer action plan.',
      'This static page is generated at build time as the first proof of concept for crawlable MakeMyIdea public pages.',
    ],
    cta: {
      label: 'Open Engine 1',
      href: siteConfigs.makeMyIdea.primaryAppRoute,
    },
  },
  {
    siteId: siteConfigs.makeMyIdea.id,
    pathname: '/pl',
    lang: 'pl',
    title: 'MakeMyIdea.Work - Rozwijaj lepsze pomysły produktowe',
    description:
      'MakeMyIdea.Work pomaga zamieniać pomysły produktowe w klarowniejsze scenariusze, pytania, decyzje i plany działania.',
    alternateLinks: makeMyIdeaAlternateLinks,
    heading: 'Rozwijaj lepsze pomysły produktowe z MakeMyIdea.Work',
    body: [
      'Użyj uporządkowanego workspace Engine 1, aby opisać pomysł, sprawdzić brakujący kontekst i zamienić wczesne myślenie w jaśniejszy plan działania.',
      'Ta statyczna strona jest generowana podczas buildu jako pierwszy krok do crawlable public pages MakeMyIdea.',
    ],
    cta: {
      label: 'Otwórz Engine 1',
      href: siteConfigs.makeMyIdea.primaryAppRoute,
    },
  },
  {
    siteId: siteConfigs.makeMyIdea.id,
    pathname: '/de',
    lang: 'de',
    title: 'MakeMyIdea.Work - Entwickle stärkere Produktideen',
    description:
      'MakeMyIdea.Work hilft, Produktideen in klarere Szenarien, Fragen, Entscheidungen und Aktionspläne zu überführen.',
    alternateLinks: makeMyIdeaAlternateLinks,
    heading: 'Entwickle stärkere Produktideen mit MakeMyIdea.Work',
    body: [
      'Nutze einen strukturierten Engine-1-Workspace, um eine Idee zu beschreiben, fehlenden Kontext zu prüfen und frühes Denken in einen klareren Aktionsplan zu überführen.',
      'Diese statische Seite wird beim Build generiert als erster Schritt zu crawlbaren öffentlichen MakeMyIdea-Seiten.',
    ],
    cta: {
      label: 'Engine 1 öffnen',
      href: siteConfigs.makeMyIdea.primaryAppRoute,
    },
  },
  ...makeMyIdeaBlogPages,
  ...makeMyProblemHomePages,
  ...makeMyProblemUseCasePages,
] as const
