export type WorkspaceTab = 'packd' | 'studio' | 'reader' | 'glossary';

export type PageMode = 'sample3' | 'all' | 'custom';

export type TranslationProvider = 'google' | 'edge' | 'cache' | 'glossary' | 'fallback';

export type JobStatus =
  | 'queued'
  | 'extracting'
  | 'translating'
  | 'rendering'
  | 'bilingual'
  | 'completed'
  | 'cancelled'
  | 'error'
  | 'awaiting_render';

export interface BookItem {
  id: string;
  title: string;
  original_filename: string;
  total_pages: number;
  translated_pages: number;
  page_range: string;
  has_bilingual: number;
  is_sample: number;
  status: string;
  provider_summary: string;
  created_at: string;
  updated_at: string;
  hasOriginal?: boolean;
  hasTranslatedVi?: boolean;
  hasBilingualFile?: boolean;
}

export interface TranslationJob {
  id: string;
  bookId: string;
  bookTitle: string;
  status: JobStatus;
  percent: number;
  currentPage: number;
  totalSelectedPages: number;
  pageNumbers: number[];
  completedBlocks: number;
  totalBlocks: number;
  activeProvider: TranslationProvider;
  providerCounts: Record<TranslationProvider, number>;
  hasBilingual: boolean;
  clientTranslate?: boolean;
  clientExtract?: boolean;
  message: string;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
}

export interface GlossaryItem {
  id: number;
  en: string;
  vi: string;
  category: string;
  curated: string;
  source: string;
}

export interface TermFixItem {
  id: number;
  wrong: string;
  right: string;
  note: string;
  source: string;
}

export interface SystemStats {
  cache: {
    totalEntries: number;
    totalHits: number;
    byProvider: Array<{ provider: string; count: number }>;
    dbSizeBytes: number;
  };
  providers: {
    google: {
      available: boolean;
      cooldownSeconds: number;
      lastError: string | null;
      totalCalls: number;
      totalErrors: number;
    };
    edge: {
      available: boolean;
      cooldownSeconds: number;
      lastError: string | null;
      totalCalls: number;
      totalErrors: number;
    };
  };
  glossaryCount: number;
  termFixesCount: number;
  booksCount: number;
}
