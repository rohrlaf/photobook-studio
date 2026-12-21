/**
 * IDML (InDesign Markup Language) writer and reader.
 *
 * IDML is a ZIP archive containing XML files:
 * - designmap.xml — main document structure
 * - Stories/Story_*.xml — text content
 * - Spreads/Spread_*.xml — page layout
 * - Resources/Fonts.xml, Styles.xml, etc.
 * - MIMEType — "application/vnd.adobe.indesign-idml-package"
 *
 * References:
 * - https://www.idml.dev/en/inside-idml.html
 * - https://github.com/paged-media/awesome-idml
 */

import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type { PhotobookDocument, Spread, Page, Frame } from '@photobook/types';

// ============================================================================
// IDML Writer
// ============================================================================

export class IDMLWriter {
  private zip: JSZip;
  private doc: PhotobookDocument;
  private storyCounter = 0;

  constructor(doc: PhotobookDocument) {
    this.doc = doc;
    this.zip = new JSZip();
  }

  /**
   * Generate the IDML file as a Buffer.
   */
  async generate(): Promise<Buffer> {
    this.addMimeType();
    this.addDesignMap();
    this.addResources();
    this.addSpreads();
    this.addStories();

    return this.zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      mimeType: 'application/vnd.adobe.indesign-idml-package',
    });
  }

  private addMimeType(): void {
    this.zip.file('mimetype', 'application/vnd.adobe.indesign-idml-package');
  }

  private addDesignMap(): void {
    const spreadRefs = this.doc.spreads
      .map((_, i) => `<Spread>Spread_${i}.xml</Spread>`)
      .join('\n      ');

    const storyRefs = this.collectStories()
      .map((_, i) => `<Story>Story_${i}.xml</Story>`)
      .join('\n      ');

    const designmap = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="document" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
  <Document DOMVersion="8.0" Self="doc_${this.doc.meta.title.replace(/\s+/g, '_')}" StoryList="${this.collectStories()
    .map((_, i) => `story_${i}`)
    .join(
      ' ',
    )}" Name="${this.escapeXml(this.doc.meta.title)}" ZeroPoint="0 0" PageWidth="${this.doc.page.width}" PageHeight="${this.doc.page.height}" BindingDirection="LeftToRight" FacingPages="${this.doc.page.facingPages}">
    <Properties>
      <PageColor type="enumeration">Paper</PageColor>
    </Properties>
    <HyperlinkURLDestinationSelf>topic_group</HyperlinkURLDestinationSelf>
    <TextWrapPreferences>
      <Properties>
        <TextWrapMode type="enumeration">None</TextWrapMode>
      </Properties>
    </TextWrapPreferences>
    ${
      spreadRefs
        ? `<SpreadList>
      ${spreadRefs}
    </SpreadList>`
        : ''
    }
    ${
      storyRefs
        ? `<StoryList>
      ${storyRefs}
    </StoryList>`
        : ''
    }
    <Layer Self="layer_1" Name="Layer 1" />
  </Document>
</aid>`;

    this.zip.file('designmap.xml', designmap);
  }

  private addResources(): void {
    // Resources/Fonts.xml
    const fontsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="resource" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
  <DocumentFontList>
    ${this.doc.resources.fonts
      .map(
        (f) =>
          `<Font Self="font_${f.id}" FontFamily="${this.escapeXml(f.family)}" Name="${this.escapeXml(f.name)}" Status="Available" FontStyleName="${f.style}" />`,
      )
      .join('\n    ')}
  </DocumentFontList>
</aid>`;
    this.zip.file('Resources/Fonts.xml', fontsXml);

    // Resources/Styles.xml
    const paragraphStyles = this.doc.resources.paragraphStyles
      .map(
        (s) =>
          `<ParagraphStyle Self="pstyle_${s.id}" Name="${this.escapeXml(s.name)}" FontSize="${s.fontSize}" Leading="${s.fontSize * s.lineHeight}" AppliedFont="font_${s.fontFamily.toLowerCase().replace(/\s+/g, '-')}" Justification="${this.mapAlign(s.align)}" SpaceBefore="${s.spaceBefore}" SpaceAfter="${s.spaceAfter}" />`,
      )
      .join('\n      ');

    const charStyles = this.doc.resources.characterStyles
      .map(
        (s) =>
          `<CharacterStyle Self="cstyle_${s.id}" Name="${this.escapeXml(s.name)}" ${s.fontWeight ? `FontStyle="${s.fontWeight}"` : ''} ${s.fontStyle ? `FontStyle="${s.fontStyle}"` : ''} ${s.color ? `FillColor="color_${s.color.replace('#', '')}"` : ''} />`,
      )
      .join('\n      ');

    const colors = this.doc.resources.colors
      .map(
        (c) =>
          `<Color Self="color_${c.hex.replace('#', '')}" Name="${this.escapeXml(c.name)}" Model="Process" Space="CMYK" ColorValue="${c.cmyk ? `${c.cmyk.c} ${c.cmyk.m} ${c.cmyk.y} ${c.cmyk.k}` : '0 0 0 100'}" />`,
      )
      .join('\n      ');

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="resource" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
  <RootParagraphStyleGroup Self="pgroup_root">
    ${paragraphStyles}
  </RootParagraphStyleGroup>
  <RootCharacterStyleGroup Self="cgroup_root">
    ${charStyles}
  </RootCharacterStyleGroup>
  <ColorList>
    ${colors}
  </ColorList>
</aid>`;
    this.zip.file('Resources/Styles.xml', stylesXml);

    // Resources/Graphic.xml (empty for now)
    const graphicXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="resource" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
</aid>`;
    this.zip.file('Resources/Graphic.xml', graphicXml);

    // Resources/Preferences.xml
    const prefsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="resource" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
  <DocumentPreferences Self="docprefs" PageWidth="${this.doc.page.width}" PageHeight="${this.doc.page.height}" FacingPages="${this.doc.page.facingPages}" />
  <MarginPreference Self="marginprefs" Top="${this.doc.page.bleed}" Left="${this.doc.page.bleed}" Bottom="${this.doc.page.bleed}" Right="${this.doc.page.bleed}" />
</aid>`;
    this.zip.file('Resources/Preferences.xml', prefsXml);
  }

  private addSpreads(): void {
    this.doc.spreads.forEach((spread, index) => {
      const spreadXml = this.generateSpreadXml(spread, index);
      this.zip.file(`Spreads/Spread_${index}.xml`, spreadXml);
    });
  }

  private generateSpreadXml(spread: Spread, index: number): string {
    const pagesXml = spread.pages.map((page) => this.generatePageXml(page)).join('\n      ');

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="spread" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
  <Spread Self="spread_${index}" PageCount="${spread.pages.length}" BindingLocation="${spread.pages.length > 1 ? 'Right' : 'None'}" AllowPageShuffle="true">
    <FlattenerPreference Self="flatpref_${index}">
      <Properties>
        <ClipComplexRegions type="boolean">false</ClipComplexRegions>
      </Properties>
    </FlattenerPreference>
    ${pagesXml}
  </Spread>
</aid>`;
  }

  private generatePageXml(page: Page): string {
    const framesXml = page.frames
      .map((frame) => this.generateFrameXml(frame, page))
      .join('\n        ');

    return `<Page Self="page_${page.id}" Name="${page.number}" AppliedMaster="master_none" OverrideList="">
      ${framesXml}
    </Page>`;
  }

  private generateFrameXml(frame: Frame, _page: Page): string {
    if (frame.content.type === 'image') {
      const imgContent = frame.content as { photoId: string; fit: string };
      // Find the photo path
      const photo = this.findPhoto(imgContent.photoId);
      const linkPath = photo ? `Links/${photo.filename}` : '';

      return `<Rectangle Self="frame_${frame.id}" ContentType="GraphicType" Visible="true" ItemTransform="1 0 0 1 ${frame.x} ${frame.y}">
        <Properties>
          <PathGeometry>
            <GeometryPathType PathOpen="false">
              <PathPointArray>
                <PathPointType Anchor="${frame.x} ${frame.y}" LeftDirection="${frame.x} ${frame.y}" RightDirection="${frame.x} ${frame.y}" />
                <PathPointType Anchor="${frame.x + frame.width} ${frame.y}" LeftDirection="${frame.x + frame.width} ${frame.y}" RightDirection="${frame.x + frame.width} ${frame.y}" />
                <PathPointType Anchor="${frame.x + frame.width} ${frame.y + frame.height}" LeftDirection="${frame.x + frame.width} ${frame.y + frame.height}" RightDirection="${frame.x + frame.width} ${frame.y + frame.height}" />
                <PathPointType Anchor="${frame.x} ${frame.y + frame.height}" LeftDirection="${frame.x} ${frame.y + frame.height}" RightDirection="${frame.x} ${frame.y + frame.height}" />
              </PathPointArray>
            </GeometryPathType>
          </PathGeometry>
        </Properties>
        <Image Self="img_${frame.id}" LinkResourceURI="file:${linkPath}" AppliedObjectStyle="ObjectStyle/$ID/[None]">
          <Properties>
            <Fit type="enumeration">${this.mapFit(imgContent.fit)}</Fit>
          </Properties>
        </Image>
      </Rectangle>`;
    }

    if (frame.content.type === 'text') {
      const storyId = this.storyCounter++;
      return `<TextFrame Self="frame_${frame.id}" ContentType="TextType" Visible="true" ItemTransform="1 0 0 1 ${frame.x} ${frame.y}" ParentStory="Story_${storyId}">
        <Properties>
          <PathGeometry>
            <GeometryPathType PathOpen="false">
              <PathPointArray>
                <PathPointType Anchor="${frame.x} ${frame.y}" LeftDirection="${frame.x} ${frame.y}" RightDirection="${frame.x} ${frame.y}" />
                <PathPointType Anchor="${frame.x + frame.width} ${frame.y}" LeftDirection="${frame.x + frame.width} ${frame.y}" RightDirection="${frame.x + frame.width} ${frame.y}" />
                <PathPointType Anchor="${frame.x + frame.width} ${frame.y + frame.height}" LeftDirection="${frame.x + frame.width} ${frame.y + frame.height}" RightDirection="${frame.x + frame.width} ${frame.y + frame.height}" />
                <PathPointType Anchor="${frame.x} ${frame.y + frame.height}" LeftDirection="${frame.x} ${frame.y + frame.height}" RightDirection="${frame.x} ${frame.y + frame.height}" />
              </PathPointArray>
            </GeometryPathType>
          </PathGeometry>
        </Properties>
      </TextFrame>`;
    }

    // Default: rectangle shape
    return `<Rectangle Self="frame_${frame.id}" Visible="true" ItemTransform="1 0 0 1 ${frame.x} ${frame.y}">
      <Properties>
        <PathGeometry>
          <GeometryPathType PathOpen="false">
            <PathPointArray>
              <PathPointType Anchor="${frame.x} ${frame.y}" LeftDirection="${frame.x} ${frame.y}" RightDirection="${frame.x} ${frame.y}" />
              <PathPointType Anchor="${frame.x + frame.width} ${frame.y}" LeftDirection="${frame.x + frame.width} ${frame.y}" RightDirection="${frame.x + frame.width} ${frame.y}" />
              <PathPointType Anchor="${frame.x + frame.width} ${frame.y + frame.height}" LeftDirection="${frame.x + frame.width} ${frame.y + frame.height}" RightDirection="${frame.x + frame.width} ${frame.y + frame.height}" />
              <PathPointType Anchor="${frame.x} ${frame.y + frame.height}" LeftDirection="${frame.x} ${frame.y + frame.height}" RightDirection="${frame.x} ${frame.y + frame.height}" />
            </PathPointArray>
          </GeometryPathType>
        </PathGeometry>
      </Properties>
    </Rectangle>`;
  }

  private addStories(): void {
    const stories = this.collectStories();
    stories.forEach((story, index) => {
      const storyXml = this.generateStoryXml(story, index);
      this.zip.file(`Stories/Story_${index}.xml`, storyXml);
    });
  }

  private collectStories(): { text: string; styleId?: string }[] {
    const stories: { text: string; styleId?: string }[] = [];
    for (const spread of this.doc.spreads) {
      for (const page of spread.pages) {
        for (const frame of page.frames) {
          if (frame.content.type === 'text') {
            const tc = frame.content as { text: string; paragraphStyleId?: string };
            stories.push({ text: tc.text, styleId: tc.paragraphStyleId });
          }
        }
      }
    }
    return stories;
  }

  private generateStoryXml(story: { text: string; styleId?: string }, index: number): string {
    const styleRef = story.styleId ? `AppliedParagraphStyle="ParagraphStyle/${story.styleId}"` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<aid style="50" type="story" readerVersion="6.0" featureSet="257" product="8.0(370)" xmlns:aid="http://ns.adobe.com/AdobeInDesign/4.0/">
  <Story Self="story_${index}" UserText="true" TrackChanges="false">
    <ParagraphStyleRange ${styleRef}>
      <CharacterStyleRange>
        <Content>${this.escapeXml(story.text)}</Content>
        <Br /**
      </CharacterStyleRange>
    </ParagraphStyleRange>
  </Story>
</aid>`;
  }

  // ==========================================================================
  // Helpers
  // ==========================================================================

  private findPhoto(photoId: string) {
    for (const collection of this.doc.collections) {
      const photo = collection.photos.find((p) => p.id === photoId);
      if (photo) return photo;
    }
    return null;
  }

  private escapeXml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  private mapAlign(align: string): string {
    const map: Record<string, string> = {
      left: 'LeftAlign',
      center: 'CenterAlign',
      right: 'RightAlign',
      justify: 'FullAlign',
    };
    return map[align] ?? 'LeftAlign';
  }

  private mapFit(fit: string): string {
    const map: Record<string, string> = {
      fill: 'ContentToFrame',
      fit: 'FrameToContent',
      stretch: 'Proportionally',
      center: 'CenterContent',
    };
    return map[fit] ?? 'ContentToFrame';
  }
}

// ============================================================================
// IDML Reader (Simplified)
// ============================================================================

export class IDMLReader {
  private zip: JSZip | null = null;

  /**
   * Read an IDML file and parse it into a PhotobookDocument.
   * This is a simplified reader — it extracts basic structure.
   */
  async read(buffer: Buffer): Promise<Partial<PhotobookDocument>> {
    this.zip = await JSZip.loadAsync(buffer);

    const designmap = await this.readFile('designmap.xml');
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
    });
    const parsed = parser.parse(designmap);

    // Extract basic document info
    const doc = parsed.aid?.Document;
    if (!doc) {
      throw new Error('Invalid IDML: no Document element in designmap.xml');
    }

    return {
      meta: {
        title: doc.Name || 'Untitled',
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
      },
      page: {
        width: parseFloat(doc.PageWidth) || 850.39,
        height: parseFloat(doc.PageHeight) || 850.39,
        bleed: 8.5,
        facingPages: doc.FacingPages === 'true',
      },
      collections: [],
      spreads: [],
      resources: {
        fonts: [],
        colors: [],
        paragraphStyles: [],
        characterStyles: [],
      },
      components: [],
    };
  }

  private async readFile(path: string): Promise<string> {
    if (!this.zip) throw new Error('No IDML file loaded');
    const file = this.zip.file(path);
    if (!file) throw new Error(`File not found in IDML: ${path}`);
    return file.async('string');
  }
}

// ============================================================================
// Convenience functions
// ============================================================================

export async function writeIDML(doc: PhotobookDocument): Promise<Buffer> {
  const writer = new IDMLWriter(doc);
  return writer.generate();
}

export async function readIDML(buffer: Buffer): Promise<Partial<PhotobookDocument>> {
  const reader = new IDMLReader();
  return reader.read(buffer);
}
