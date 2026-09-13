export type BlogLanguage = 'English' | 'Polish'
export type BlogId = 'blog-1' | 'blog-2' | 'blog-3'

export type BlogArticleSeo = {
  id: BlogId
  language: BlogLanguage
  lang: 'en' | 'pl'
  slug: string
  title: string
  description: string
}

export const blogArticleSlugs: Record<BlogLanguage, Record<BlogId, string>> = {
  English: {
    'blog-1': 'you-dont-need-more-ideas-you-need-better-questions-en',
    'blog-2': 'from-sales-pitch-to-action-plan-in-15-minutes-en',
    'blog-3': 'can-ai-save-your-weekend-en',
  },
  Polish: {
    'blog-1': 'you-dont-need-more-ideas-you-need-better-questions-pl',
    'blog-2': 'from-sales-pitch-to-action-plan-in-15-minutes-pl',
    'blog-3': 'can-ai-save-your-weekend-pl',
  },
} as const

export const blogArticleSeo: readonly BlogArticleSeo[] = [
  {
    id: 'blog-1',
    language: 'English',
    lang: 'en',
    slug: blogArticleSlugs.English['blog-1'],
    title: 'You don’t need more ideas. You need better questions.',
    description:
      'See how facilitation and AI can help engineering teams move from incomplete information and time pressure to a concrete action plan.',
  },
  {
    id: 'blog-1',
    language: 'Polish',
    lang: 'pl',
    slug: blogArticleSlugs.Polish['blog-1'],
    title: 'Nie potrzebujesz więcej pomysłów. Potrzebujesz lepszych pytań.',
    description:
      'Zobacz, jak podejście facilitation oraz AI pomagają zespołom inżynierskim przejść od niepełnych danych i presji czasu do konkretnego planu działania.',
  },
  {
    id: 'blog-2',
    language: 'English',
    lang: 'en',
    slug: blogArticleSlugs.English['blog-2'],
    title: 'From Sales Pitch to Action Plan in 15 Minutes',
    description:
      'Learn how to move from a customer need your company has never solved before to a concrete action plan before the first solution is developed.',
  },
  {
    id: 'blog-2',
    language: 'Polish',
    lang: 'pl',
    slug: blogArticleSlugs.Polish['blog-2'],
    title: 'Od rozmowy handlowej do action planu w 15 minut',
    description:
      'Zobacz, jak przejść od potrzeby klienta, której firma wcześniej nie realizowała, do konkretnego planu działania zanim powstanie pierwsze rozwiązanie.',
  },
  {
    id: 'blog-3',
    language: 'English',
    lang: 'en',
    slug: blogArticleSlugs.English['blog-3'],
    title: 'Can AI Save Your Weekend?',
    description:
      'A practical example of combining project-manager experience with AI to create a useful action-plan starting point in a few minutes.',
  },
  {
    id: 'blog-3',
    language: 'Polish',
    lang: 'pl',
    slug: blogArticleSlugs.Polish['blog-3'],
    title: 'Czy AI może uratować Twój weekend?',
    description:
      'Praktyczny przykład połączenia doświadczenia kierownika projektu z AI, aby w kilkanaście minut stworzyć punkt startowy do dalszych decyzji.',
  },
] as const

export const blogArticleSeoBySlug = new Map(blogArticleSeo.map((article) => [article.slug, article]))
