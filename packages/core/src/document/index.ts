import { v4 as uuid } from 'uuid';
import type {
  PhotobookDocument,
  Collection,
  Photo,
  Spread,
  Page,
  Frame,
  DocumentResources,
  ComponentDefinition,
  Placement,
} from '@photobook/types';
import { ensureCover } from './cover.js';

// ============================================================================
// Document Factory
// ============================================================================

export interface CreateDocumentOptions {
  title: string;
  author?: string;
  pageWidth?: number; // in points
  pageHeight?: number;
  bleed?: number;
  facingPages?: boolean;
  binding?: 'perfect' | 'layflat' | 'spiral' | 'saddle';
}

/**
 * Page size presets in points (1/72 inch)
 */
export const PAGE_PRESETS: Record<string, { width: number; height: number; name: string }> = {
  '20x20cm': { width: 566.93, height: 566.93, name: '20×20 cm' },
  '30x30cm': { width: 850.39, height: 850.39, name: '30×30 cm' },
  '21x30cm': { width: 595.28, height: 850.39, name: 'A4 (21×30 cm)' },
  '15x20cm': { width: 425.2, height: 566.93, name: '15×20 cm' },
  '25x25cm': { width: 708.66, height: 708.66, name: '25×25 cm' },
  '30x20cm': { width: 850.39, height: 566.93, name: '30×20 cm (landscape)' },
};

export function createDocument(options: CreateDocumentOptions): PhotobookDocument {
  const now = new Date().toISOString();
  const preset = PAGE_PRESETS['30x30cm'];

  const doc: PhotobookDocument = {
    version: '0.1.0',
    meta: {
      title: options.title,
      author: options.author,
      created: now,
      modified: now,
      generator: '@photobook/core',
    },
    page: {
      width: options.pageWidth ?? preset.width,
      height: options.pageHeight ?? preset.height,
      bleed: options.bleed ?? 8.5, // 3mm standard bleed
      facingPages: options.facingPages ?? true,
      binding: options.binding ?? 'layflat',
    },
    collections: [],
    spreads: [],
    resources: createDefaultResources(),
    components: createDefaultComponents(),
  };

  // Every book has a mandatory wrap-around cover (back + spine + front)
  ensureCover(doc);
  return doc;
}

function createDefaultResources(): DocumentResources {
  return {
    fonts: [
      { id: 'font-inter', name: 'Inter', family: 'Inter', style: 'regular' },
      { id: 'font-inter-bold', name: 'Inter Bold', family: 'Inter', style: 'bold' },
      { id: 'font-lora', name: 'Lora', family: 'Lora', style: 'regular' },
      { id: 'font-lora-bold', name: 'Lora Bold', family: 'Lora', style: 'bold' },
      {
        id: 'font-playfair',
        name: 'Playfair Display',
        family: 'Playfair Display',
        style: 'regular',
      },
      {
        id: 'font-playfair-bold',
        name: 'Playfair Display Bold',
        family: 'Playfair Display',
        style: 'bold',
      },
    ],
    colors: [
      { id: 'color-black', name: 'Black', hex: '#000000', cmyk: { c: 0, m: 0, y: 0, k: 100 } },
      { id: 'color-white', name: 'White', hex: '#FFFFFF', cmyk: { c: 0, m: 0, y: 0, k: 0 } },
      { id: 'color-accent', name: 'Accent', hex: '#E63946', cmyk: { c: 0, m: 80, y: 80, k: 0 } },
    ],
    paragraphStyles: [
      {
        id: 'style-title',
        name: 'Title',
        fontFamily: 'Playfair Display',
        fontSize: 36,
        lineHeight: 1.2,
        align: 'left',
        spaceBefore: 0,
        spaceAfter: 12,
        color: '#000000',
      },
      {
        id: 'style-heading',
        name: 'Heading',
        fontFamily: 'Inter',
        fontSize: 24,
        lineHeight: 1.3,
        align: 'left',
        spaceBefore: 12,
        spaceAfter: 8,
        color: '#000000',
      },
      {
        id: 'style-body',
        name: 'Body',
        fontFamily: 'Inter',
        fontSize: 12,
        lineHeight: 1.6,
        align: 'left',
        spaceBefore: 0,
        spaceAfter: 6,
        color: '#333333',
      },
      {
        id: 'style-caption',
        name: 'Caption',
        fontFamily: 'Inter',
        fontSize: 10,
        lineHeight: 1.4,
        align: 'left',
        spaceBefore: 4,
        spaceAfter: 0,
        color: '#666666',
      },
      // Approved caption theme (see CAPTION_GEOMETRY in ../text): title in
      // Lora 18pt regular, subtitle in Inter 8pt uppercase with 0.08em
      // letter-spacing. Generators reference these by id only.
      {
        id: 'style-caption-title',
        name: 'Caption Title',
        fontFamily: 'Lora, Georgia, serif',
        fontSize: 18,
        lineHeight: 1.3,
        align: 'left',
        spaceBefore: 0,
        spaceAfter: 0,
        color: '#1a1a1a',
        fontWeight: 'normal',
      },
      {
        id: 'style-caption-subtitle',
        name: 'Caption Subtitle',
        fontFamily: 'Inter, sans-serif',
        fontSize: 8,
        lineHeight: 1.3,
        align: 'left',
        spaceBefore: 0,
        spaceAfter: 0,
        color: '#666666',
        textTransform: 'uppercase',
        letterSpacing: 0.08,
      },
    ],
    characterStyles: [
      { id: 'char-bold', name: 'Bold', fontWeight: 'bold' },
      { id: 'char-italic', name: 'Italic', fontStyle: 'italic' },
      { id: 'char-accent', name: 'Accent', color: '#E63946' },
    ],
  };
}

function createDefaultComponents(): ComponentDefinition[] {
  return [
    {
      id: 'component-chapter-intro',
      name: 'Chapter Intro',
      description: 'Title, description, and hero image for chapter openings',
      category: 'editorial',
      frames: [
        {
          id: 'cf-title',
          type: 'text',
          x: 0.1,
          y: 0.1,
          width: 0.8,
          height: 0.15,
          contentBinding: 'title',
        },
        {
          id: 'cf-description',
          type: 'text',
          x: 0.1,
          y: 0.28,
          width: 0.8,
          height: 0.12,
          contentBinding: 'description',
        },
        {
          id: 'cf-image',
          type: 'image',
          x: 0.1,
          y: 0.45,
          width: 0.8,
          height: 0.45,
          contentBinding: 'image',
        },
      ],
      props: [
        { name: 'title', type: 'text', label: 'Title', defaultValue: 'Chapter Title' },
        { name: 'description', type: 'text', label: 'Description', defaultValue: '' },
        { name: 'image', type: 'image', label: 'Hero Image' },
      ],
      spacing: 16,
    },
    {
      id: 'component-photo-caption',
      name: 'Photo with Caption',
      description: 'Image with a caption below',
      category: 'editorial',
      frames: [
        {
          id: 'cf-image',
          type: 'image',
          x: 0,
          y: 0,
          width: 1,
          height: 0.85,
          contentBinding: 'image',
        },
        {
          id: 'cf-caption',
          type: 'text',
          x: 0,
          y: 0.87,
          width: 1,
          height: 0.13,
          contentBinding: 'caption',
        },
      ],
      props: [
        { name: 'image', type: 'image', label: 'Photo' },
        { name: 'caption', type: 'text', label: 'Caption', defaultValue: '' },
      ],
      spacing: 8,
    },
  ];
}

// ============================================================================
// Collection Management
// ============================================================================

export function createCollection(name: string, path: string): Collection {
  return {
    id: `collection-${uuid()}`,
    name,
    path,
    photos: [],
  };
}

export function addPhotoToCollection(
  collection: Collection,
  photo: Omit<Photo, 'id' | 'collectionId' | 'placements'>,
): Photo {
  const newPhoto: Photo = {
    ...photo,
    id: `photo-${uuid()}`,
    collectionId: collection.id,
    placements: [],
  };
  collection.photos.push(newPhoto);
  return newPhoto;
}

// ============================================================================
// Spread & Page Management
// ============================================================================

export function createSpread(pages: Page[]): Spread {
  return {
    id: `spread-${uuid()}`,
    pages,
  };
}

export function createPage(number: number): Page {
  return {
    id: `page-${uuid()}`,
    number,
    frames: [],
  };
}

export function addFrameToPage(page: Page, frame: Omit<Frame, 'id'>): Frame {
  const newFrame: Frame = {
    ...frame,
    id: `frame-${uuid()}`,
  };
  page.frames.push(newFrame);
  return newFrame;
}

/** Spread-level counterpart of addFrameToPage: the frame belongs to the
 *  SPREAD (Spread.frames, geometry in spread coordinates) and spans both
 *  pages across the gutter as one continuous frame. */
export function addFrameToSpread(spread: Spread, frame: Omit<Frame, 'id'>): Frame {
  const newFrame: Frame = {
    ...frame,
    id: `frame-${uuid()}`,
  };
  (spread.frames ??= []).push(newFrame);
  return newFrame;
}

// ============================================================================
// Photo Placement Tracking
// ============================================================================

export function trackPlacement(
  doc: PhotobookDocument,
  photoId: string,
  spreadId: string,
  pageId: string,
  frameId: string,
): void {
  // Find the photo
  for (const collection of doc.collections) {
    const photo = collection.photos.find((p) => p.id === photoId);
    if (photo) {
      // Find page number
      const spread = doc.spreads.find((s) => s.id === spreadId);
      const page = spread?.pages.find((p) => p.id === pageId);
      const pageNumber = page?.number ?? 0;

      // Add placement record
      const placement: Placement = {
        spreadId,
        pageId,
        frameId,
        pageNumber,
      };

      // Remove existing placement for this frame (if any)
      photo.placements = photo.placements.filter((p) => p.frameId !== frameId);
      photo.placements.push(placement);
      return;
    }
  }
}

export function getPhotoPlacements(doc: PhotobookDocument, photoId: string): Placement[] {
  for (const collection of doc.collections) {
    const photo = collection.photos.find((p) => p.id === photoId);
    if (photo) {
      return photo.placements;
    }
  }
  return [];
}

export function getUnusedPhotos(doc: PhotobookDocument): Photo[] {
  const unused: Photo[] = [];
  for (const collection of doc.collections) {
    for (const photo of collection.photos) {
      if (photo.placements.length === 0 && !photo.hidden) {
        unused.push(photo);
      }
    }
  }
  return unused;
}

export function getUsedPhotos(doc: PhotobookDocument): Photo[] {
  const used: Photo[] = [];
  for (const collection of doc.collections) {
    for (const photo of collection.photos) {
      if (photo.placements.length > 0) {
        used.push(photo);
      }
    }
  }
  return used;
}

// ============================================================================
// Document Validation
// ============================================================================

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
}

export interface ValidationError {
  code: string;
  message: string;
  path?: string;
}

export interface ValidationWarning {
  code: string;
  message: string;
  path?: string;
}

export function validateDocument(doc: PhotobookDocument): ValidationResult {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];

  // Check page dimensions
  if (doc.page.width <= 0 || doc.page.height <= 0) {
    errors.push({
      code: 'INVALID_PAGE_SIZE',
      message: 'Page width and height must be positive',
      path: 'page',
    });
  }

  // Check for orphaned photo references
  const photoIds = new Set<string>();
  for (const collection of doc.collections) {
    for (const photo of collection.photos) {
      photoIds.add(photo.id);
    }
  }

  for (const spread of doc.spreads) {
    for (const page of spread.pages) {
      for (const frame of page.frames) {
        if (frame.content.type === 'image') {
          const imageContent = frame.content as { photoId: string };
          if (!photoIds.has(imageContent.photoId)) {
            errors.push({
              code: 'ORPHANED_PHOTO_REF',
              message: `Frame references non-existent photo: ${imageContent.photoId}`,
              path: `spreads[${spread.id}].pages[${page.id}].frames[${frame.id}]`,
            });
          }
        }
      }
    }
  }

  // Warn about unused photos
  const unusedCount = getUnusedPhotos(doc).length;
  if (unusedCount > 0) {
    warnings.push({
      code: 'UNUSED_PHOTOS',
      message: `${unusedCount} photo(s) not placed in the document`,
    });
  }

  // Warn about empty pages (cover panels are often intentionally empty)
  for (const spread of doc.spreads) {
    for (const page of spread.pages) {
      if (page.number <= 0) continue; // cover panel (back/spine/front)
      if (page.frames.length === 0) {
        warnings.push({
          code: 'EMPTY_PAGE',
          message: `Page ${page.number} has no content`,
          path: `spreads[${spread.id}].pages[${page.id}]`,
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
