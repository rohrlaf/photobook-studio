import type {
  PrintService,
  PrintProduct,
  PrintConfiguration,
  CostEstimate,
  CostBreakdownItem,
} from '@photobook/types';

// ============================================================================
// Print Service Profiles
// ============================================================================

export const PRINT_SERVICES: PrintService[] = [
  // ------------------------------------------------------------------------
  // Saal Digital
  // ------------------------------------------------------------------------
  {
    id: 'saal-digital',
    name: 'Saal Digital',
    description: 'Premium photo books and fine art prints. German quality, worldwide shipping.',
    website: 'https://www.saal-digital.com',
    countries: ['DE', 'AT', 'CH', 'US', 'UK', 'FR', 'NL', 'BE', 'EU'],
    currency: 'EUR',
    hasApi: false,
    preferredPdfMode: 'spreads',
    exportSpec: {
      format: 'pdf',
      colorSpace: 'sRGB',
      minDpi: 150,
      recommendedDpi: 300,
      bleedMm: 3,
      cropMarks: false,
      maxFileSizeMb: 2000,
      pdfVersion: '1.4',
      notes:
        'Upload via saal-digital.at web designer only (no desktop app). Their importer extracts each PDF page as a JPEG and reflows images into the product spreads — page aspect must match the product (inner spread 42.6×27.6 cm for Fotobuch 21x28) or images get cropped. Cover and inner pages upload as separate PDFs.',
    },
    products: [
      {
        id: 'saal-a4-portrait-layflat',
        serviceId: 'saal-digital',
        name: 'Fotobuch 21 x 28 (Hardcover)',
        description:
          'Marketed as "A4-Hochformat". Real data from saal-digital.at: closed book 21.5×27.5 cm, inner spread 42.6×27.6 cm (single page ≈ 21.3×27.6 cm), layflat, FUJIFILM Crystal Archive HD paper. PDF upload via web only; their importer extracts page images and reflows them into spreads.',
        category: 'photo-book',
        sizes: [
          {
            id: '21x28-portrait',
            name: '21×28 cm Portrait (A4-Hochformat)',
            widthMm: 213,
            heightMm: 276,
            orientation: 'portrait',
            priceModifier: 0,
          },
          {
            id: 'a4-landscape',
            name: 'A4 Landscape (30×21 cm)',
            widthMm: 297,
            heightMm: 210,
            orientation: 'landscape',
            priceModifier: 0,
          },
          {
            id: '20x20',
            name: '20×20 cm Square',
            widthMm: 200,
            heightMm: 200,
            orientation: 'square',
            priceModifier: -5,
          },
          {
            id: '30x30',
            name: '30×30 cm Square',
            widthMm: 300,
            heightMm: 300,
            orientation: 'square',
            priceModifier: 15,
          },
        ],
        bindings: [
          {
            id: 'layflat',
            name: 'Layflat',
            description: 'Pages lay completely flat — ideal for panoramas',
            priceModifier: 0,
          },
          {
            id: 'perfect-bound',
            name: 'Perfect Bound',
            description: 'Traditional book binding',
            priceModifier: -8,
          },
        ],
        paperTypes: [
          {
            id: 'photo-paper-glossy',
            name: 'Photo Paper Glossy',
            description: 'Brilliant colors, slight reflection',
            gsm: 200,
            finish: 'glossy',
            priceModifier: 0,
          },
          {
            id: 'photo-paper-silk',
            name: 'Photo Paper Silk',
            description: 'Elegant matte finish',
            gsm: 200,
            finish: 'silk',
            priceModifier: 5,
          },
          {
            id: 'fine-art',
            name: 'Fine Art Paper',
            description: 'Museum-quality matte paper',
            gsm: 310,
            finish: 'fine-art',
            priceModifier: 15,
          },
        ],
        coverMaterials: [
          {
            id: 'hardcover-photo',
            name: 'Hardcover with Photo',
            description: 'Full photo wrap cover',
            priceModifier: 0,
          },
          {
            id: 'hardcover-linen',
            name: 'Hardcover Linen',
            description: 'Elegant linen texture',
            priceModifier: 8,
          },
          {
            id: 'hardcover-leather',
            name: 'Hardcover Leather',
            description: 'Premium genuine leather',
            priceModifier: 25,
          },
          {
            id: 'softcover',
            name: 'Softcover',
            description: 'Flexible paperback cover',
            priceModifier: -10,
          },
        ],
        pageCount: {
          min: 26,
          max: 160, // saal-digital.at product page: "Seitenanzahl: mindestens 26, maximal 160"
          step: 2,
          additionalPageCost: 1.48, // estimated from observed 82-page config (112.64€ incl. 29.99€ base)
        },
        basePrice: 29.99, // observed 30-day best price on saal-digital.at (list 43.99€)
        priceModifiers: [
          { id: 'extra-pages', name: 'Additional pages', type: 'per-page', value: 0.8 },
        ],
      },
      {
        id: 'saal-professional-line',
        serviceId: 'saal-digital',
        name: 'Professional Line',
        description: 'Premium photo book with thick pages and exceptional color reproduction.',
        category: 'photo-book',
        sizes: [
          {
            id: '22x30-portrait',
            name: '22×30 cm Portrait',
            widthMm: 220,
            heightMm: 300,
            orientation: 'portrait',
            priceModifier: 0,
          },
          {
            id: '30x22-landscape',
            name: '30×22 cm Landscape',
            widthMm: 300,
            heightMm: 220,
            orientation: 'landscape',
            priceModifier: 0,
          },
          {
            id: '30x30-square',
            name: '30×30 cm Square',
            widthMm: 300,
            heightMm: 300,
            orientation: 'square',
            priceModifier: 10,
          },
        ],
        bindings: [
          {
            id: 'layflat',
            name: 'Layflat',
            description: 'Standard for Professional Line',
            priceModifier: 0,
          },
        ],
        paperTypes: [
          {
            id: 'pro-photo-glossy',
            name: 'Professional Photo Paper',
            gsm: 250,
            finish: 'glossy',
            priceModifier: 0,
          },
          {
            id: 'pro-photo-silk',
            name: 'Professional Silk',
            gsm: 250,
            finish: 'silk',
            priceModifier: 8,
          },
        ],
        coverMaterials: [
          { id: 'pro-hardcover-photo', name: 'Hardcover Photo Wrap', priceModifier: 0 },
          { id: 'pro-hardcover-linen', name: 'Hardcover Linen', priceModifier: 12 },
          { id: 'pro-hardcover-leather', name: 'Hardcover Leather', priceModifier: 35 },
        ],
        pageCount: {
          min: 26,
          max: 160,
          step: 2,
          additionalPageCost: 1.2,
        },
        basePrice: 59.99,
        priceModifiers: [],
      },
    ],
  },

  // ------------------------------------------------------------------------
  // Pixum
  // ------------------------------------------------------------------------
  {
    id: 'pixum',
    name: 'Pixum',
    description: 'Europes largest photo service. Wide product range, competitive prices.',
    website: 'https://www.pixum.de',
    countries: ['DE', 'AT', 'CH', 'FR', 'NL', 'BE', 'UK', 'IE', 'EU'],
    currency: 'EUR',
    hasApi: false,
    preferredPdfMode: 'pages',
    exportSpec: {
      format: 'pdf',
      colorSpace: 'sRGB',
      minDpi: 150,
      recommendedDpi: 300,
      bleedMm: 3,
      cropMarks: false,
      maxFileSizeMb: 1000,
      notes: 'Upload via Pixum software or web interface.',
    },
    products: [
      {
        id: 'pixum-photo-book',
        serviceId: 'pixum',
        name: 'Pixum Photo Book',
        description: 'Classic photo book with various sizes and cover options.',
        category: 'photo-book',
        sizes: [
          {
            id: 'pixum-a4-p',
            name: 'A4 Portrait',
            widthMm: 210,
            heightMm: 297,
            orientation: 'portrait',
            priceModifier: 0,
          },
          {
            id: 'pixum-a4-l',
            name: 'A4 Landscape',
            widthMm: 297,
            heightMm: 210,
            orientation: 'landscape',
            priceModifier: 0,
          },
          {
            id: 'pixum-20x20',
            name: '20×20 cm',
            widthMm: 200,
            heightMm: 200,
            orientation: 'square',
            priceModifier: -4,
          },
          {
            id: 'pixum-30x30',
            name: '30×30 cm',
            widthMm: 300,
            heightMm: 300,
            orientation: 'square',
            priceModifier: 12,
          },
        ],
        bindings: [
          { id: 'pixum-layflat', name: 'Layflat', priceModifier: 0 },
          { id: 'pixum-standard', name: 'Standard Binding', priceModifier: -6 },
        ],
        paperTypes: [
          {
            id: 'pixum-standard-paper',
            name: 'Standard Paper',
            gsm: 150,
            finish: 'glossy',
            priceModifier: 0,
          },
          {
            id: 'pixum-photo-paper',
            name: 'Photo Paper',
            gsm: 200,
            finish: 'glossy',
            priceModifier: 6,
          },
        ],
        coverMaterials: [
          { id: 'pixum-softcover', name: 'Softcover', priceModifier: -8 },
          { id: 'pixum-hardcover', name: 'Hardcover', priceModifier: 0 },
          { id: 'pixum-hardcover-photo', name: 'Hardcover with Photo', priceModifier: 5 },
        ],
        pageCount: {
          min: 22,
          max: 200,
          step: 2,
          additionalPageCost: 0.6,
        },
        basePrice: 24.95,
        priceModifiers: [],
      },
    ],
  },

  // ------------------------------------------------------------------------
  // WhiteWall
  // ------------------------------------------------------------------------
  {
    id: 'whitewall',
    name: 'WhiteWall',
    description: 'Premium fine art prints and photo books. Museum quality.',
    website: 'https://www.whitewall.com',
    countries: ['DE', 'AT', 'CH', 'US', 'UK', 'FR', 'EU', 'WW'],
    currency: 'EUR',
    hasApi: true,
    apiDocs: 'https://www.whitewall.com/api',
    preferredPdfMode: 'pages',
    exportSpec: {
      format: 'pdf',
      colorSpace: 'AdobeRGB',
      minDpi: 300,
      recommendedDpi: 300,
      bleedMm: 3,
      cropMarks: true,
      maxFileSizeMb: 500,
      notes: 'API available for direct ordering. AdobeRGB recommended.',
    },
    products: [
      {
        id: 'whitewall-photo-book',
        serviceId: 'whitewall',
        name: 'WhiteWall Photo Book',
        description: 'Gallery-quality photo book with premium materials.',
        category: 'photo-book',
        sizes: [
          {
            id: 'ww-21x28',
            name: '21×28 cm',
            widthMm: 210,
            heightMm: 280,
            orientation: 'portrait',
            priceModifier: 0,
          },
          {
            id: 'ww-28x21',
            name: '28×21 cm',
            widthMm: 280,
            heightMm: 210,
            orientation: 'landscape',
            priceModifier: 0,
          },
          {
            id: 'ww-30x30',
            name: '30×30 cm',
            widthMm: 300,
            heightMm: 300,
            orientation: 'square',
            priceModifier: 20,
          },
        ],
        bindings: [{ id: 'ww-layflat', name: 'Layflat', priceModifier: 0 }],
        paperTypes: [
          {
            id: 'ww-fine-art',
            name: 'Fine Art Paper',
            gsm: 310,
            finish: 'fine-art',
            priceModifier: 0,
          },
        ],
        coverMaterials: [
          { id: 'ww-linen', name: 'Linen Hardcover', priceModifier: 0 },
          { id: 'ww-leather', name: 'Leather Hardcover', priceModifier: 30 },
        ],
        pageCount: {
          min: 20,
          max: 100,
          step: 2,
          additionalPageCost: 1.5,
        },
        basePrice: 49.0,
        priceModifiers: [],
      },
    ],
  },
];

// ============================================================================
// Helper Functions
// ============================================================================

export function getPrintService(id: string): PrintService | undefined {
  return PRINT_SERVICES.find((s) => s.id === id);
}

/**
 * Returns the preferred PDF page mode for a print service.
 * 'spreads' = one PDF page per spread (e.g. Saal Digital's importer maps
 * one PDF page to one spread); 'pages' = one PDF page per single page.
 * Defaults to 'pages' when the service doesn't specify a preference.
 */
export function getPreferredPdfMode(serviceId: string | undefined): 'spreads' | 'pages' {
  if (!serviceId) return 'pages';
  return getPrintService(serviceId)?.preferredPdfMode ?? 'pages';
}

export function getPrintProduct(serviceId: string, productId: string): PrintProduct | undefined {
  const service = getPrintService(serviceId);
  return service?.products.find((p) => p.id === productId);
}

export function listPrintServices(): PrintService[] {
  return PRINT_SERVICES;
}

// ============================================================================
// Cost Estimation
// ============================================================================

export function estimateCost(config: PrintConfiguration): CostEstimate | null {
  const service = getPrintService(config.serviceId);
  if (!service) return null;

  const product = getPrintProduct(config.serviceId, config.productId);
  if (!product) return null;

  const size = product.sizes.find((s) => s.id === config.sizeId);
  const binding = product.bindings.find((b) => b.id === config.bindingId);
  const paper = product.paperTypes.find((p) => p.id === config.paperTypeId);
  const cover = product.coverMaterials.find((c) => c.id === config.coverMaterialId);

  if (!size || !binding || !paper || !cover) return null;

  const breakdown: CostBreakdownItem[] = [];

  // Base price
  breakdown.push({
    label: `${product.name} (base)`,
    amount: product.basePrice,
    type: 'base',
  });

  // Size modifier
  if (size.priceModifier !== 0) {
    breakdown.push({
      label: `Size: ${size.name}`,
      amount: size.priceModifier,
      type: 'modifier',
    });
  }

  // Binding modifier
  if (binding.priceModifier !== 0) {
    breakdown.push({
      label: `Binding: ${binding.name}`,
      amount: binding.priceModifier,
      type: 'modifier',
    });
  }

  // Paper modifier
  if (paper.priceModifier !== 0) {
    breakdown.push({
      label: `Paper: ${paper.name}`,
      amount: paper.priceModifier,
      type: 'modifier',
    });
  }

  // Cover modifier
  if (cover.priceModifier !== 0) {
    breakdown.push({
      label: `Cover: ${cover.name}`,
      amount: cover.priceModifier,
      type: 'modifier',
    });
  }

  // Additional pages
  const basePages = product.pageCount.min;
  const additionalPages = Math.max(0, config.pageCount - basePages);
  const additionalPagesCost = additionalPages * (product.pageCount.additionalPageCost ?? 0);
  if (additionalPagesCost > 0) {
    breakdown.push({
      label: `${additionalPages} additional pages`,
      amount: additionalPagesCost,
      type: 'modifier',
    });
  }

  const total = breakdown.reduce((sum, item) => sum + item.amount, 0);

  return {
    basePrice: product.basePrice,
    sizeModifier: size.priceModifier,
    bindingModifier: binding.priceModifier,
    paperModifier: paper.priceModifier,
    coverModifier: cover.priceModifier,
    additionalPagesCost,
    optionsCost: 0,
    total: Math.round(total * 100) / 100,
    currency: service.currency,
    breakdown,
  };
}

/**
 * Get the recommended page settings for a print product.
 * Returns page dimensions in points (1/72 inch).
 */
export function getPageSettingsForProduct(
  serviceId: string,
  productId: string,
  sizeId: string,
): { width: number; height: number; bleed: number } | null {
  const product = getPrintProduct(serviceId, productId);
  if (!product) return null;

  const size = product.sizes.find((s) => s.id === sizeId);
  if (!size) return null;

  const service = getPrintService(serviceId);
  const bleedMm = service?.exportSpec.bleedMm ?? 3;

  // Convert mm to points (1mm = 2.83465 points)
  const mmToPt = 2.83465;

  return {
    width: size.widthMm * mmToPt,
    height: size.heightMm * mmToPt,
    bleed: bleedMm * mmToPt,
  };
}

/**
 * Validate a print configuration against product constraints.
 */
export function validatePrintConfig(config: PrintConfiguration): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const product = getPrintProduct(config.serviceId, config.productId);

  if (!product) {
    errors.push(`Product not found: ${config.productId}`);
    return { valid: false, errors };
  }

  // Page count validation
  if (config.pageCount < product.pageCount.min) {
    errors.push(`Minimum ${product.pageCount.min} pages required`);
  }
  if (config.pageCount > product.pageCount.max) {
    errors.push(`Maximum ${product.pageCount.max} pages allowed`);
  }
  if (config.pageCount % product.pageCount.step !== 0) {
    errors.push(`Page count must be divisible by ${product.pageCount.step}`);
  }

  // Size validation
  if (!product.sizes.find((s) => s.id === config.sizeId)) {
    errors.push(`Invalid size: ${config.sizeId}`);
  }

  // Binding validation
  if (!product.bindings.find((b) => b.id === config.bindingId)) {
    errors.push(`Invalid binding: ${config.bindingId}`);
  }

  return { valid: errors.length === 0, errors };
}
