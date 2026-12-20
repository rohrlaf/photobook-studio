---
name: style-match
description: Apply the style from an inspiration reference (book, service, or personal favorite) to the current project
triggers:
  - "make it look like"
  - "match the style of"
  - "use the same style as"
  - "style match"
tags:
  - style
  - inspiration
  - design
version: "1.0"
---

# Style Match

Apply the visual style from an inspiration reference to the current photobook project.

## Steps

1. **List available inspirations**:
   ```
   photobook inspiration list
   ```

2. **Ask which inspiration to match** (or infer from context)

3. **Load the inspiration style**:
   - Read the style rules from `~/.photobook/inspiration/<id>/meta.json`
   - Extract layout patterns, colors, typography, spacing

4. **Apply style to current project**:
   - Update fonts to match inspiration typography
   - Apply color palette from inspiration
   - Use layout templates that match the inspiration's patterns
   - Adjust spacing to match

5. **Re-layout** affected pages if needed

## Example

User: "Make it look like my favorite book from last year"

1. Find inspiration "best-book-2025" in library
2. Load its style: Playfair Display headings, generous spacing, full-bleed landscapes
3. Apply to current project
4. Re-layout pages using matching templates

## Creating New Inspirations

Users can add inspirations by:
- Saving a finished project as an inspiration: `photobook inspiration save <project-path> --name "My Best Book"`
- Manually creating `~/.photobook/inspiration/<id>/meta.json`
- Extracting style from a service (e.g., Saal Digital's layflat style)
