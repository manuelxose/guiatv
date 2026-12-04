import * as mongoose from 'mongoose';
import type { ProgrammeEditorial } from '@/domain/services/programmeEditorial';
import { Schema } from 'mongoose';

export interface ProgrammeImageVariant { url: string; width: number; height: number }
/** `url`/`width`/`height` are the large variant; `source` says where it came from (channel_logo = no programme image). */
export interface ProgrammeImage extends ProgrammeImageVariant {
  source: 'tmdb' | 'epg' | 'channel_logo';
  originalUrl: string;
  variants: ProgrammeImageVariant[];
  /** Fingerprint of the candidate list it was chosen from: the job redoes the brand only when that list changes. */
  candidatesKey: string;
  storedAt: Date;
}

export interface ITVProgramBrandDocument {
  brandKey: string;
  title: string;
  normalizedTitle: string;
  titleAliases: string[];
  editorialCategory?: string;
  genre?: string;
  tmdbId?: number;
  /** A2: per-episode keys merged into this brand; B2 301s their old /programas slugs here. */
  legacyBrandKeys?: string[];
  mediaId?: string;
  /** A6: computed slot/channels/watchOnline plus curated (sourced) presenters/format/summary. */
  editorial?: ProgrammeEditorial & { computedAt?: Date };
  assets?: Record<string, any>;
  /** A7: our own copy of the brand's image (scripts/programme-images.ts). Outside `assets`, which every precompute rewrites. */
  image?: ProgrammeImage;
  /** A8: stored by scripts/brand-indexability.ts (domain/services/brandIndexability.ts); absent until its first run. */
  indexable?: boolean;
  indexableReason?: string;
  indexableComputedAt?: Date;
  sourceProvenance?: Record<string, any>;
  updatedFromDates?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const TVProgramBrandSchema = new Schema<ITVProgramBrandDocument>(
  {
    brandKey: { type: String, required: true, index: { name: 'idx_tvbrands_brandKey', unique: true } },
    title: { type: String, required: true, trim: true },
    normalizedTitle: { type: String, required: true, trim: true, index: { name: 'idx_tvbrands_normalizedTitle' } },
    titleAliases: { type: [String], default: [], index: { name: 'idx_tvbrands_titleAliases' } },
    editorialCategory: { type: String, trim: true, index: true },
    genre: { type: String, trim: true },
    tmdbId: { type: Number, sparse: true, index: true },
    legacyBrandKeys: { type: [String], default: undefined, index: { name: 'idx_tvbrands_legacyBrandKeys', sparse: true } },
    mediaId: { type: String },
    editorial: { type: Schema.Types.Mixed as any },
    assets: { type: Schema.Types.Mixed as any },
    image: { type: Schema.Types.Mixed as any },
    indexable: { type: Boolean },
    indexableReason: { type: String },
    indexableComputedAt: { type: Date },
    sourceProvenance: { type: Schema.Types.Mixed as any },
    updatedFromDates: { type: [String], default: [] },
  },
  {
    timestamps: true,
    collection: 'tv_program_brands',
  }
);

TVProgramBrandSchema.index({ normalizedTitle: 1, updatedAt: -1 });
TVProgramBrandSchema.index({ titleAliases: 1, updatedAt: -1 });

export const TVProgramBrandModel = mongoose.model<ITVProgramBrandDocument>(
  'TVProgramBrand',
  TVProgramBrandSchema
);
