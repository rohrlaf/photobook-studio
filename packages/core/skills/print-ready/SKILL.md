---
name: print-ready
description: Prepare a photobook for printing — validate, configure print service, and export
triggers:
  - "prepare for print"
  - "get this ready to print"
  - "export for printing"
  - "print ready"
  - "send to printer"
tags:
  - print
  - export
  - validation
version: "1.0"
---

# Print Ready

Prepare a photobook for professional printing. Validates the document, configures the print service, and exports a print-ready file.

## Steps

1. **Validate the document**:
   ```
   photobook validate
   ```
   Fix any errors before proceeding.

2. **Check page count** against print service requirements:
   - Minimum pages (usually 20-26)
   - Maximum pages (varies by product)
   - Page count must be divisible by 2 (spreads)

3. **Configure print service** (if not already set):
   - Use the user's default service from preferences
   - Or ask which service/product to use
   - Apply size, binding, paper, and cover selections

4. **Check image resolution**:
   - Ensure all photos meet minimum DPI (usually 150-300)
   - Warn about low-resolution images

5. **Export**:
   ```
   photobook export --format pdf
   ```
   Or for IDML workflow:
   ```
   photobook export --format idml
   ```

6. **Report**:
   - Final page count
   - Estimated cost
   - Export file location
   - Any warnings or issues

## Print Service Specs

| Service | Min DPI | Color | Bleed | Format |
|---------|--------|-------|-------|--------|
| Saal Digital | 150 | sRGB | 3mm | PDF |
| Pixum | 150 | sRGB | 3mm | PDF |
| WhiteWall | 300 | AdobeRGB | 3mm | PDF |

## Common Issues

- **Page count too low**: Add more photos or duplicate best spreads
- **Page count not divisible by 2**: Add or remove one page
- **Low resolution photos**: Replace or use smaller frames
- **Missing bleed**: Re-export with bleed enabled
