/**
 * @photobook/types — Shared type definitions for the photobook ecosystem
 *
 * This package defines the core data model that maps to IDML (InDesign Markup Language)
 * concepts while remaining simple enough for agents to work with directly.
 */

// ============================================================================
// Document
// ============================================================================

/**
 * Root photobook document. Maps to an IDML document structure.
 */
export interface PhotobookDocument {
  $schema?: string;
  version: string;
  meta: DocumentMeta;
  page: PageSettings;
  collections: Collection[];
  spreads: Spread[];
  resources: DocumentResources;
  components: ComponentDefinition[];
  /** Print service configuration (optional) */
  printConfig?: PrintConfiguration;
  /** Whether the book has a wrap-around cover (back + spine + front) */
  hasCover?: boolean;
  /** Spine width in points (calculated from page count) */
  spineWidth?: number;
}

export interface DocumentMeta {
  title: string;
  author?: string;
  description?: string;
  created: string; // ISO 8601
  modified: string; // ISO 8601
  generator?: string;
}

export interface PageSettings {
  /** Page width in points (1/72 inch) */
  width: number;
  /** Page height in points */
  height: number;
  /** Bleed margin in points */
  bleed: number;
  /** Whether to use facing pages (spreads) */
  facingPages: boolean;
  /** Binding style */
  binding?: 'perfect' | 'layflat' | 'spiral' | 'saddle';
}

export interface DocumentResources {
  fonts: FontResource[];
  colors: ColorResource[];
  paragraphStyles: ParagraphStyle[];
  characterStyles: CharacterStyle[];
}

// ============================================================================
// Collections & Photos
// ============================================================================

/**
 * A named collection of photos, typically mapping to a source folder.
 * Preserves the organizational structure from the user's filesystem.
 */
export interface Collection {
  id: string;
  name: string;
  /** Relative path from project root to the source folder */
  path: string;
  /** Description or notes about this collection */
  description?: string;
  photos: Photo[];
  /** Optional cover photo ID for this collection */
  coverPhotoId?: string;
}

export interface Photo {
  id: string;
  /** Relative path from project root */
  path: string;
  /** Relative path to a downscaled preview image (optional, for fast/low-memory display) */
  previewPath?: string;
  /** Original filename */
  filename: string;
  width: number;
  height: number;
  /** Calculated aspect ratio (width/height) */
  aspectRatio: number;
  /** ID of the collection this photo belongs to */
  collectionId: string;
  /** Where this photo is placed in the document */
  placements: Placement[];
  /** EXIF/metadata (optional) */
  metadata?: PhotoMetadata;
  /** User notes/tags */
  tags?: string[];
  /** Mark as favorite */
  favorite?: boolean;
  /** Hidden from auto-layout */
  hidden?: boolean;
}

export interface PhotoMetadata {
  dateTaken?: string;
  camera?: string;
  lens?: string;
  focalLength?: number;
  aperture?: number;
  iso?: number;
  shutterSpeed?: string;
  gps?: {
    latitude: number;
    longitude: number;
  };
}

/**
 * Records where a photo is used in the document.
 * Enables "which page is this photo on?" queries.
 */
export interface Placement {
  spreadId: string;
  pageId: string;
  frameId: string;
  pageNumber: number;
}

// ============================================================================
// Spreads & Pages
// ============================================================================

/**
 * A spread is one or two pages side by side (like an open book).
 */
export interface Spread {
  id: string;
  /** 'cover' = wrap-around cover spread (back/spine/front panels), 'content' or undefined = regular pages */
  type?: 'cover' | 'content';
  /** Page IDs in order (1 for single page, 2 for facing pages) */
  pages: Page[];
  /**
   * Spread-level frames — content that belongs to the SPREAD, not to a page,
   * and spans both pages across the gutter as ONE frame with ONE crop
   * (e.g. a cross-gutter panorama). Replaces the old workaround of two
   * matched page frames with complementary anchorX/offsetX.
   *
   * Geometry is in SPREAD coordinates: x in [0, total spread width]
   * (0 = left edge of the first page; for a 2-page content spread the gutter
   * sits at x = page width), y in [0, page height] — the same vertical axis
   * as page frames. Content fields (fit/anchorX/offsetX/contentScale/…)
   * behave exactly as on page frames; the crop math is frame-relative, so a
   * spread frame is just a wide frame.
   *
   * Render order: spread frames paint ABOVE page frames in every renderer
   * (PDF export, editor canvas, spread cards), ordered by zIndex within this
   * list. Absent on older documents — page frames are untouched and old
   * files load unchanged.
   */
  frames?: Frame[];
  /** Optional background color or image */
  background?: Background;
  /** Editorial review metadata (approval lock-in) — travels with the file */
  review?: SpreadReview;
}

/**
 * Editorial review metadata for a spread (lock-in list, proposal #57).
 * Lives inside the document so the app is the source of truth and the
 * generator can carry approvals across rebuilds (matched by photo-id
 * signature; geometry drift raises `conflict` instead of silent drift).
 */
export interface SpreadReview {
  /** absent = unreviewed · 'seen' = looked at · 'approved' = liked · 'locked' = must not change · 'rework' = redo in next rebuild (marker, not an approval) */
  status: 'seen' | 'approved' | 'locked' | 'rework';
  /** Free-form note (shown in the review popover) */
  note?: string;
  /** ISO timestamp of the last review action */
  reviewedAt: string;
  /** Hash of the document build at review time — cites an exact build */
  buildHash?: string;
  /** Hash of the spread's frame geometry — the conflict-detection input */
  geometryHash?: string;
  /** Set when current geometry differs from geometryHash (app load / rebuild) */
  conflict?: boolean;
  /** Locked spreads only: exact frame geometry to reproduce verbatim on rebuild */
  pinnedFrames?: PinnedFrame[];
}

/** A frame snapshot for locked-spread verbatim reproduction (proposal #57).
 *  Page frames carry `pageIndex`; spread-level frames (Spread.frames) carry
 *  `scope: 'spread'` instead — their geometry is already in spread
 *  coordinates, so no page index applies. */
export type PinnedFrame =
  | (Omit<Frame, 'id'> & { pageIndex: number; scope?: 'page' })
  | (Omit<Frame, 'id'> & { scope: 'spread' });

export interface Page {
  id: string;
  /**
   * Page number in the book (1-indexed for content pages).
   * Cover panels are not counted: 0 = back cover, -1 = spine, -2 = front cover.
   */
  number: number;
  /** Frames placed on this page */
  frames: Frame[];
  /** Optional page background */
  background?: Background;
  /** Notes about this page */
  notes?: string;
}

export interface Background {
  type: 'color' | 'image';
  color?: string;
  imagePath?: string;
  opacity?: number;
}

// ============================================================================
// Frames
// ============================================================================

/**
 * A frame is a rectangular region on a page that holds content.
 * Maps to IDML's Rectangle/GraphicLine/TextFrame elements.
 */
export interface Frame {
  id: string;
  type: FrameType;
  /** Position from top-left of page, in points */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Rotation in degrees (clockwise) */
  rotation: number;
  /** Z-order (higher = on top) */
  zIndex: number;
  /** Frame content */
  content: FrameContent;
  /** Layout constraints */
  constraints?: FrameConstraints;
  /** Visual styling */
  style?: FrameStyle;
  /** User notes */
  notes?: string;
  /** Lock frame from editing */
  locked?: boolean;
}

export type FrameType = 'image' | 'text' | 'component' | 'shape';

export type FrameContent = ImageContent | TextContent | ComponentContent | ShapeContent;

export interface ImageContent {
  type: 'image';
  /** Photo ID reference */
  photoId: string;
  /** How the image fits in the frame */
  fit: 'fill' | 'fit' | 'stretch' | 'center';
  /** Focal point for 'fill' mode (0-1, relative to image) */
  focalPoint?: { x: number; y: number };
  /** Corner radius in points */
  cornerRadius?: number;
}

export interface TextContent {
  type: 'text';
  /** Text content (supports basic markdown-like formatting) */
  text: string;
  /** Paragraph style reference */
  paragraphStyleId?: string;
  /** Character style reference */
  characterStyleId?: string;
  /** Text alignment */
  align?: 'left' | 'center' | 'right' | 'justify';
  /** Vertical alignment */
  verticalAlign?: 'top' | 'middle' | 'bottom';
}

export interface ComponentContent {
  type: 'component';
  /** Reference to a component definition */
  componentId: string;
  /** Property values passed to the component */
  props: Record<string, unknown>;
}

export interface ShapeContent {
  type: 'shape';
  shape: 'rectangle' | 'ellipse' | 'line';
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
}

export interface FrameConstraints {
  /** Lock to a specific aspect ratio (width/height) */
  aspectRatio?: number;
  /** Preset aspect ratio name */
  aspectRatioPreset?: '1:1' | '3:2' | '4:3' | '16:9' | '2:3' | '3:4' | '9:16' | 'native';
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  /** Snap to grid/spacing guides */
  snap?: boolean;
}

export interface FrameStyle {
  /** Background color */
  backgroundColor?: string;
  /** Border */
  border?: {
    color: string;
    width: number;
    style: 'solid' | 'dashed' | 'dotted';
  };
  /** Drop shadow */
  shadow?: {
    color: string;
    blur: number;
    offsetX: number;
    offsetY: number;
  };
  /** Opacity (0-1) */
  opacity?: number;
}

// ============================================================================
// Components (Reusable Blocks)
// ============================================================================

/**
 * A reusable component definition, like a title+text+image block
 * for chapter intros or recurring patterns.
 */
export interface ComponentDefinition {
  id: string;
  name: string;
  description?: string;
  /** Category for organization */
  category?: string;
  /** Thumbnail/preview image path */
  thumbnail?: string;
  /** Component structure — a mini-layout of frames */
  frames: ComponentFrame[];
  /** Configurable properties */
  props: ComponentProp[];
  /** Default spacing between sub-frames */
  spacing?: number;
}

export interface ComponentFrame {
  id: string;
  type: FrameType;
  /** Relative position within component (0-1 or points) */
  x: number | string;
  y: number | string;
  width: number | string;
  height: number | string;
  /** Which prop maps to this frame's content */
  contentBinding?: string;
  /** Default content if no binding */
  defaultContent?: Partial<FrameContent>;
  constraints?: FrameConstraints;
  style?: FrameStyle;
}

export interface ComponentProp {
  name: string;
  type: 'text' | 'image' | 'number' | 'boolean' | 'select';
  label: string;
  description?: string;
  defaultValue?: unknown;
  /** For 'select' type */
  options?: { label: string; value: string }[];
  /** For 'image' type — filter by collection */
  collectionFilter?: string;
}

// ============================================================================
// Resources (Fonts, Colors, Styles)
// ============================================================================

export interface FontResource {
  id: string;
  name: string;
  family: string;
  style: 'regular' | 'bold' | 'italic' | 'bold-italic';
  /** Path to font file (optional, for embedding) */
  path?: string;
}

export interface ColorResource {
  id: string;
  name: string;
  /** Hex color (e.g. "#FF5733") */
  hex: string;
  /** CMYK values (0-100) for print */
  cmyk?: { c: number; m: number; y: number; k: number };
}

export interface ParagraphStyle {
  id: string;
  name: string;
  fontFamily: string;
  fontSize: number; // in points
  lineHeight: number; // multiplier
  align: 'left' | 'center' | 'right' | 'justify';
  spaceBefore: number; // in points
  spaceAfter: number; // in points
  color?: string;
  fontWeight?: 'normal' | 'bold' | 'light';
  /** Letter spacing in em (fraction of the font size) */
  letterSpacing?: number;
  textTransform?: 'none' | 'uppercase';
}

export interface CharacterStyle {
  id: string;
  name: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'bold' | 'light';
  fontStyle?: 'normal' | 'italic';
  color?: string;
  textDecoration?: 'none' | 'underline' | 'line-through';
}

// ============================================================================
// Layout Templates
// ============================================================================

export interface LayoutTemplate {
  id: string;
  name: string;
  description?: string;
  category: 'grid' | 'editorial' | 'component' | 'spread';
  thumbnail?: string;
  /** Number of photos this template expects (per page, or per spread for
   *  spread-level templates) */
  photoCount: number;
  /** Page orientation */
  orientation?: 'portrait' | 'landscape' | 'any';
  /** Frame definitions (relative positions 0-1). For spread-level templates
   *  this is the first page's frames (fallback for per-page tools). */
  frames: TemplateFrame[];
  /** Spread-level templates: frame definitions per page (relative 0-1).
   *  fillSpread uses these when present — each page gets its own geometry,
   *  so facing pages are designed as one unit. */
  pages?: TemplateFrame[][];
  /**
   * Spread-frame templates (the Spread.frames model): frames that belong to
   * the SPREAD and span both pages across the gutter as ONE frame with ONE
   * crop. Geometry is normalized to the FULL spread width (x/width: 0-1 of
   * 2× page width on a facing-pages spread) and the page height (y/height) —
   * fillSpread lands them in Spread.frames (spread coordinates). Per-page
   * tools cannot express these; `frames` remains the per-page fallback
   * (empty for pure spread-frame templates).
   */
  spreadFrames?: TemplateFrame[];
  /** Spacing between frames in points */
  spacing?: number;
  /** Page margin in points */
  margin?: number;
}

export interface TemplateFrame {
  type: FrameType;
  /** Relative x position (0-1 of page width) */
  x: number;
  /** Relative y position (0-1 of page height) */
  y: number;
  /** Relative width (0-1 of page width) */
  width: number;
  /** Relative height (0-1 of page height) */
  height: number;
  constraints?: FrameConstraints;
  style?: FrameStyle;
  /** For text frames */
  defaultText?: string;
  paragraphStyleId?: string;
}

// ============================================================================
// Project State (for CLI/UI)
// ============================================================================

export interface ProjectState {
  document: PhotobookDocument;
  /** Absolute path to project root */
  projectPath: string;
  /** Currently selected page/spread (UI state) */
  selection?: {
    spreadId?: string;
    pageId?: string;
    frameId?: string;
    photoId?: string;
  };
  /** UI preferences */
  preferences?: UserPreferences;
}

export interface UserPreferences {
  showGrid?: boolean;
  showGuides?: boolean;
  snapToGrid?: boolean;
  gridSize?: number;
  defaultSpacing?: number;
  zoomLevel?: number;
}

// ============================================================================
// Export Options
// ============================================================================

export interface ExportOptions {
  format: 'pdf' | 'idml' | 'html';
  outputPath?: string;
  /** Include bleed area */
  includeBleed?: boolean;
  /** Include crop marks */
  cropMarks?: boolean;
  /** PDF quality preset */
  quality?: 'draft' | 'standard' | 'high' | 'press';
  /** Color profile */
  colorProfile?: 'sRGB' | 'CMYK' | 'AdobeRGB';
  /**
   * PDF only: export inner pages as double-page spreads (one PDF page per
   * layflat spread, continuous across the gutter) instead of single pages.
   * Saal Digital's PDF import maps one PDF page to one spread, so their
   * upload needs this. Default false (single pages).
   */
  spreads?: boolean;
}

// ============================================================================
// Print Services
// ============================================================================

/**
 * A print service provider (e.g. Saal Digital, Pixum, WhiteWall).
 * Defines available products, pricing, and export requirements.
 */
export interface PrintService {
  id: string;
  name: string;
  description?: string;
  website?: string;
  logo?: string;
  /** Supported countries */
  countries: string[];
  /** Currency for pricing */
  currency: string;
  /** Available products */
  products: PrintProduct[];
  /** Export specifications */
  exportSpec: PrintExportSpec;
  /** API integration available */
  hasApi: boolean;
  /** API documentation URL */
  apiDocs?: string;
  /**
   * Preferred PDF page mode for this service's import workflow.
   * 'spreads' = one PDF page per spread (Saal Digital maps one PDF page to
   * one spread); 'pages' = one PDF page per single page. Defaults to 'pages'
   * when absent.
   */
  preferredPdfMode?: 'spreads' | 'pages';
}

/**
 * A specific product offered by a print service.
 * e.g. "Saal Digital A4 Portrait Layflat Photo Book"
 */
export interface PrintProduct {
  id: string;
  serviceId: string;
  name: string;
  description?: string;
  /** Category (e.g. "photo-book", "fine-art-print") */
  category: string;
  /** Available sizes */
  sizes: PrintSize[];
  /** Available binding types */
  bindings: PrintBinding[];
  /** Available paper types */
  paperTypes: PrintPaperType[];
  /** Available cover materials */
  coverMaterials: PrintCoverMaterial[];
  /** Page count constraints */
  pageCount: {
    min: number;
    max: number;
    /** Page count must be divisible by this (e.g. 2 for spreads) */
    step: number;
    /** Cost per additional page beyond base */
    additionalPageCost?: number;
  };
  /** Base pricing */
  basePrice: number;
  /** Price modifiers */
  priceModifiers: PrintPriceModifier[];
}

export interface PrintSize {
  id: string;
  name: string;
  /** Width in mm */
  widthMm: number;
  /** Height in mm */
  heightMm: number;
  /** Orientation */
  orientation: 'portrait' | 'landscape' | 'square';
  /** Price modifier (added to base price) */
  priceModifier: number;
}

export interface PrintBinding {
  id: string;
  name: string;
  description?: string;
  priceModifier: number;
}

export interface PrintPaperType {
  id: string;
  name: string;
  description?: string;
  /** GSM (grams per square meter) */
  gsm?: number;
  finish: 'glossy' | 'matte' | 'silk' | 'fine-art';
  priceModifier: number;
}

export interface PrintCoverMaterial {
  id: string;
  name: string;
  description?: string;
  priceModifier: number;
}

export interface PrintPriceModifier {
  id: string;
  name: string;
  description?: string;
  type: 'fixed' | 'percentage' | 'per-page';
  value: number;
  /** Optional condition for when this modifier applies */
  condition?: {
    field: string;
    operator: 'eq' | 'gt' | 'lt' | 'gte' | 'lte';
    value: unknown;
  };
}

/**
 * Export specifications required by a print service.
 */
export interface PrintExportSpec {
  /** Required file format */
  format: 'pdf' | 'idml' | 'jpg' | 'tiff';
  /** Color space */
  colorSpace: 'sRGB' | 'AdobeRGB' | 'CMYK';
  /** Minimum DPI */
  minDpi: number;
  /** Recommended DPI */
  recommendedDpi: number;
  /** Bleed in mm */
  bleedMm: number;
  /** Whether crop marks are required */
  cropMarks: boolean;
  /** Maximum file size in MB */
  maxFileSizeMb?: number;
  /** PDF version required */
  pdfVersion?: string;
  /** Additional notes */
  notes?: string;
}

/**
 * User's print configuration for a project.
 * Stored in the project document.
 */
export interface PrintConfiguration {
  serviceId: string;
  productId: string;
  sizeId: string;
  bindingId: string;
  paperTypeId: string;
  coverMaterialId: string;
  pageCount: number;
  /** Estimated cost based on current configuration */
  estimatedCost?: number;
  /** Currency */
  currency?: string;
  /** Additional options selected */
  options?: Record<string, boolean | string | number>;
}

/**
 * Result of a cost estimation query.
 */
export interface CostEstimate {
  basePrice: number;
  sizeModifier: number;
  bindingModifier: number;
  paperModifier: number;
  coverModifier: number;
  additionalPagesCost: number;
  optionsCost: number;
  total: number;
  currency: string;
  breakdown: CostBreakdownItem[];
}

export interface CostBreakdownItem {
  label: string;
  amount: number;
  type: 'base' | 'modifier' | 'option';
}

// ============================================================================
// AI Skills & Personalization
// ============================================================================

/**
 * A reusable AI skill definition (SKILL.md format).
 * Skills are markdown files with YAML frontmatter that describe
 * workflows an AI agent can execute.
 */
export interface Skill {
  /** Unique skill identifier (from filename or frontmatter) */
  id: string;
  /** Human-readable name */
  name: string;
  /** Description of what this skill does */
  description: string;
  /** Trigger phrases that activate this skill */
  triggers: string[];
  /** The full markdown content (instructions for the agent) */
  content: string;
  /** Parsed frontmatter metadata */
  frontmatter: SkillFrontmatter;
  /** Source file path */
  path: string;
  /** Whether this is a built-in or user skill */
  source: 'builtin' | 'user' | 'project';
}

export interface SkillFrontmatter {
  name: string;
  description: string;
  triggers?: string[];
  /** Required CLI commands or tools */
  requires?: string[];
  /** Optional parameters the skill accepts */
  params?: SkillParam[];
  /** Version of the skill format */
  version?: string;
  /** Author */
  author?: string;
  /** Tags for categorization */
  tags?: string[];
}

export interface SkillParam {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'select';
  description: string;
  required?: boolean;
  default?: unknown;
  options?: string[];
}

/**
 * User preferences for photobook creation.
 * Stored in ~/.photobook/preferences.json
 */
export interface UserPreferences {
  version: string;
  style: StylePreferences;
  printService: PrintServicePreferences;
  layoutRules: LayoutRules;
  ai: AiPreferences;
}

export interface StylePreferences {
  /** Favorite layout template IDs */
  favoriteLayouts: string[];
  /** Default font for body text */
  defaultFont: string;
  /** Font for headings/titles */
  headingFont: string;
  /** Default spacing preset */
  defaultSpacing: 'tight' | 'normal' | 'generous';
  /** Preferred binding type */
  preferredBinding: 'layflat' | 'perfect' | 'spiral' | 'saddle';
  /** Accent color (hex) */
  colorAccent: string;
  /** Preferred page size preset */
  defaultPageSize: string;
}

export interface PrintServicePreferences {
  /** Default print service ID */
  defaultService: string;
  /** Default product ID */
  defaultProduct: string;
  /** Default size ID */
  defaultSize: string;
  /** Default binding ID */
  defaultBinding: string;
  /** Default paper type ID */
  defaultPaper: string;
  /** Default cover material ID */
  defaultCover: string;
}

export interface LayoutRules {
  /** Maximum photos per page */
  maxPhotosPerPage: number;
  /** Use full-bleed for landscape photos */
  fullBleedForLandscapes: boolean;
  /** Add chapter intro page for each collection */
  chapterIntroPerCollection: boolean;
  /** Minimum photos before creating a new page */
  minPhotosPerPage: number;
  /** Preferred grid density */
  gridDensity: 'sparse' | 'normal' | 'dense';
}

export interface AiPreferences {
  /** Default AI model to use for suggestions */
  defaultModel?: string;
  /** Enable AI layout suggestions */
  enableLayoutSuggestions: boolean;
  /** Enable AI culling suggestions */
  enableCullingSuggestions: boolean;
  /** Auto-apply skills based on triggers */
  autoApplySkills: boolean;
}

/**
 * An inspiration reference — a book, style, or service to learn from.
 */
export interface Inspiration {
  id: string;
  name: string;
  description: string;
  /** Source type */
  type: 'book' | 'service-style' | 'personal';
  /** Source URL or reference */
  source?: string;
  /** Extracted style rules */
  style: InspirationStyle;
  /** Path to reference files */
  path: string;
  /** Tags */
  tags: string[];
}

export interface InspirationStyle {
  /** Layout patterns observed */
  layouts: string[];
  /** Color palette */
  colors: string[];
  /** Typography notes */
  typography: string;
  /** Spacing/margin notes */
  spacing: string;
  /** General style notes for the AI */
  notes: string;
}
