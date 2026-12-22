import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';
import type { Skill, SkillFrontmatter, UserPreferences, Inspiration } from '@photobook/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================================
// Default Preferences
// ============================================================================

export const DEFAULT_PREFERENCES: UserPreferences = {
  version: '0.1.0',
  style: {
    favoriteLayouts: ['grid-2x2-spaced', 'full-bleed', 'title-intro'],
    defaultFont: 'Inter',
    headingFont: 'Playfair Display',
    defaultSpacing: 'normal',
    preferredBinding: 'layflat',
    colorAccent: '#E63946',
    defaultPageSize: '30x30cm',
  },
  printService: {
    defaultService: 'saal-digital',
    defaultProduct: 'saal-a4-portrait-layflat',
    defaultSize: 'a4-portrait',
    defaultBinding: 'layflat',
    defaultPaper: 'photo-paper-glossy',
    defaultCover: 'hardcover-photo',
  },
  layoutRules: {
    maxPhotosPerPage: 6,
    fullBleedForLandscapes: true,
    chapterIntroPerCollection: true,
    minPhotosPerPage: 1,
    gridDensity: 'normal',
  },
  ai: {
    enableLayoutSuggestions: true,
    enableCullingSuggestions: true,
    autoApplySkills: true,
  },
};

// ============================================================================
// Directory Helpers
// ============================================================================

export function getPhotobookHome(): string {
  return path.join(os.homedir(), '.photobook');
}

export function getSkillsDir(): string {
  return path.join(getPhotobookHome(), 'skills');
}

export function getPreferencesPath(): string {
  return path.join(getPhotobookHome(), 'preferences.json');
}

export function getInspirationDir(): string {
  return path.join(getPhotobookHome(), 'inspiration');
}

export function getProjectSkillsDir(projectPath: string): string {
  return path.join(projectPath, '.photobook', 'skills');
}

// ============================================================================
// Preferences
// ============================================================================

export async function loadPreferences(): Promise<UserPreferences> {
  const prefsPath = getPreferencesPath();
  try {
    const content = await fs.promises.readFile(prefsPath, 'utf-8');
    const parsed = JSON.parse(content) as Partial<UserPreferences>;
    // Merge with defaults
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      style: { ...DEFAULT_PREFERENCES.style, ...parsed.style },
      printService: { ...DEFAULT_PREFERENCES.printService, ...parsed.printService },
      layoutRules: { ...DEFAULT_PREFERENCES.layoutRules, ...parsed.layoutRules },
      ai: { ...DEFAULT_PREFERENCES.ai, ...parsed.ai },
    };
  } catch {
    // Return defaults if file doesn't exist
    return DEFAULT_PREFERENCES;
  }
}

export async function savePreferences(prefs: UserPreferences): Promise<void> {
  const prefsPath = getPreferencesPath();
  await fs.promises.mkdir(path.dirname(prefsPath), { recursive: true });
  await fs.promises.writeFile(prefsPath, JSON.stringify(prefs, null, 2), 'utf-8');
}

export async function ensurePhotobookHome(): Promise<void> {
  const dirs = [getPhotobookHome(), getSkillsDir(), getInspirationDir()];
  for (const dir of dirs) {
    await fs.promises.mkdir(dir, { recursive: true });
  }

  // Create default preferences if they don't exist
  const prefsPath = getPreferencesPath();
  try {
    await fs.promises.access(prefsPath);
  } catch {
    await savePreferences(DEFAULT_PREFERENCES);
  }
}

// ============================================================================
// SKILL.md Parsing
// ============================================================================

/**
 * Parse a SKILL.md file content into a Skill object.
 * SKILL.md format:
 * ---
 * name: skill-name
 * description: What this skill does
 * triggers:
 *   - "phrase 1"
 *   - "phrase 2"
 * ---
 * # Skill Title
 *
 * Instructions for the agent...
 */
export function parseSkillMd(
  content: string,
  filePath: string,
  source: 'builtin' | 'user' | 'project',
): Skill {
  const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let frontmatter: SkillFrontmatter = {
    name: path.basename(filePath, '.md'),
    description: '',
  };
  let body = content;

  if (frontmatterMatch) {
    const fmContent = frontmatterMatch[1];
    frontmatter = parseYamlFrontmatter(fmContent);
    body = content.slice(frontmatterMatch[0].length).trim();
  }

  return {
    id: frontmatter.name || path.basename(filePath, '.md'),
    name: frontmatter.name || path.basename(filePath, '.md'),
    description: frontmatter.description || '',
    triggers: frontmatter.triggers || [],
    content: body,
    frontmatter,
    path: filePath,
    source,
  };
}

/**
 * Simple YAML frontmatter parser (handles basic key-value and arrays).
 */
function parseYamlFrontmatter(content: string): SkillFrontmatter {
  const result: Partial<SkillFrontmatter> = {};
  const lines = content.split('\n');
  let currentKey: string | null = null;
  let currentArray: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Array item
    if (trimmed.startsWith('- ')) {
      const value = trimmed
        .slice(2)
        .trim()
        .replace(/^["']|["']$/g, '');
      currentArray.push(value);
      continue;
    }

    // Save previous array if any
    if (currentKey && currentArray.length > 0) {
      (result as Record<string, unknown>)[currentKey] = currentArray;
      currentArray = [];
    }

    // Key-value pair
    const colonIndex = trimmed.indexOf(':');
    if (colonIndex > 0) {
      currentKey = trimmed.slice(0, colonIndex).trim();
      const value = trimmed
        .slice(colonIndex + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
      if (value) {
        (result as Record<string, unknown>)[currentKey] = value;
        currentKey = null;
      }
      // If no value, it might be an array (handled on next lines)
    }
  }

  // Save final array
  if (currentKey && currentArray.length > 0) {
    (result as Record<string, unknown>)[currentKey] = currentArray;
  }

  return result as SkillFrontmatter;
}

// ============================================================================
// Skills Loading
// ============================================================================

/**
 * Load all skills from a directory.
 */
export async function loadSkillsFromDir(
  dir: string,
  source: 'builtin' | 'user' | 'project',
): Promise<Skill[]> {
  const skills: Skill[] = [];
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.md')) {
        const filePath = path.join(dir, entry.name);
        const content = await fs.promises.readFile(filePath, 'utf-8');
        skills.push(parseSkillMd(content, filePath, source));
      } else if (entry.isDirectory()) {
        // Support SKILL.md inside subdirectories
        const skillMdPath = path.join(dir, entry.name, 'SKILL.md');
        try {
          const content = await fs.promises.readFile(skillMdPath, 'utf-8');
          skills.push(parseSkillMd(content, skillMdPath, source));
        } catch {
          // No SKILL.md in this directory, skip
        }
      }
    }
  } catch {
    // Directory doesn't exist
  }
  return skills;
}

/**
 * Load all available skills (builtin + user + project).
 */
export async function loadAllSkills(projectPath?: string): Promise<Skill[]> {
  const allSkills: Skill[] = [];

  // Built-in skills (from the package)
  // __dirname is dist/skills/ after build, so go up to package root then into skills/
  const builtinDir = path.join(__dirname, '..', '..', 'skills');
  allSkills.push(...(await loadSkillsFromDir(builtinDir, 'builtin')));

  // User skills (~/.photobook/skills/)
  allSkills.push(...(await loadSkillsFromDir(getSkillsDir(), 'user')));

  // Project skills (.photobook/skills/ in project)
  if (projectPath) {
    allSkills.push(...(await loadSkillsFromDir(getProjectSkillsDir(projectPath), 'project')));
  }

  return allSkills;
}

/**
 * Find skills matching a trigger phrase.
 */
export function findMatchingSkills(skills: Skill[], input: string): Skill[] {
  const lowerInput = input.toLowerCase();
  return skills.filter(
    (skill) =>
      skill.triggers.some((trigger) => lowerInput.includes(trigger.toLowerCase())) ||
      lowerInput.includes(skill.name.toLowerCase()) ||
      lowerInput.includes(skill.id.toLowerCase()),
  );
}

// ============================================================================
// Inspiration Library
// ============================================================================

export async function loadInspirations(): Promise<Inspiration[]> {
  const inspirations: Inspiration[] = [];
  const dir = getInspirationDir();

  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const metaPath = path.join(dir, entry.name, 'meta.json');
        try {
          const content = await fs.promises.readFile(metaPath, 'utf-8');
          const meta = JSON.parse(content);
          inspirations.push({
            id: entry.name,
            name: meta.name || entry.name,
            description: meta.description || '',
            type: meta.type || 'personal',
            source: meta.source,
            style: meta.style || {
              layouts: [],
              colors: [],
              typography: '',
              spacing: '',
              notes: '',
            },
            path: path.join(dir, entry.name),
            tags: meta.tags || [],
          });
        } catch {
          // Skip invalid entries
        }
      }
    }
  } catch {
    // Directory doesn't exist
  }

  return inspirations;
}

export async function saveInspiration(inspiration: Inspiration): Promise<void> {
  const dir = path.join(getInspirationDir(), inspiration.id);
  await fs.promises.mkdir(dir, { recursive: true });

  const meta = {
    name: inspiration.name,
    description: inspiration.description,
    type: inspiration.type,
    source: inspiration.source,
    style: inspiration.style,
    tags: inspiration.tags,
  };

  await fs.promises.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf-8');
}

// ============================================================================
// Skill Execution Context
// ============================================================================

/**
 * Build the context string that an AI agent should receive,
 * including relevant skills, preferences, and inspirations.
 */
export async function buildAgentContext(projectPath?: string, userInput?: string): Promise<string> {
  const parts: string[] = [];

  // Load preferences
  const prefs = await loadPreferences();
  parts.push('## User Preferences');
  parts.push(`- Favorite layouts: ${prefs.style.favoriteLayouts.join(', ')}`);
  parts.push(`- Fonts: ${prefs.style.headingFont} (headings), ${prefs.style.defaultFont} (body)`);
  parts.push(`- Spacing: ${prefs.style.defaultSpacing}`);
  parts.push(`- Preferred binding: ${prefs.style.preferredBinding}`);
  parts.push(`- Default print service: ${prefs.printService.defaultService}`);
  parts.push(`- Max photos per page: ${prefs.layoutRules.maxPhotosPerPage}`);
  parts.push(
    `- Chapter intro per collection: ${prefs.layoutRules.chapterIntroPerCollection ? 'yes' : 'no'}`,
  );
  parts.push('');

  // Load skills
  const skills = await loadAllSkills(projectPath);
  if (userInput) {
    const matching = findMatchingSkills(skills, userInput);
    if (matching.length > 0) {
      parts.push('## Relevant Skills');
      for (const skill of matching) {
        parts.push(`### ${skill.name}`);
        parts.push(skill.content);
        parts.push('');
      }
    }
  }

  // List all available skills
  if (skills.length > 0) {
    parts.push('## Available Skills');
    for (const skill of skills) {
      parts.push(`- **${skill.name}**: ${skill.description}`);
    }
    parts.push('');
  }

  // Load inspirations
  const inspirations = await loadInspirations();
  if (inspirations.length > 0) {
    parts.push('## Inspiration Library');
    for (const insp of inspirations) {
      parts.push(`- **${insp.name}**: ${insp.description}`);
      if (insp.style.notes) {
        parts.push(`  Style notes: ${insp.style.notes}`);
      }
    }
    parts.push('');
  }

  return parts.join('\n');
}
